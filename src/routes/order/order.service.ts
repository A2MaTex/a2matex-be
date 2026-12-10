import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { EntitlementStatus } from '../../shared/constants/entitlement.constant.ts';
import { ORDER_OFFER_SNAPSHOT_SCHEMA_VERSION } from '../../shared/constants/order.constant.ts';
import { ProductOfferType } from '../../shared/constants/product-offer.constant.ts';
import { ProductStatus } from '../../shared/constants/product.constant.ts';
import { UserWalletKind } from '../../shared/constants/wallet.constant.ts';
import { Transactional } from '../../shared/decorators/transactional.decorator.ts';
import { ProductLockRepository } from '../../shared/repositories/product-lock.repo.ts';
import { TransactionService } from '../../shared/services/transaction.service.ts';
import { getPagination } from '../../shared/utils/pagination.ts';
import {
  isPrismaError,
  isTransactionTimeoutPrismaError,
  isUniqueConstraintPrismaError,
} from '../../shared/utils/prisma.ts';
import { EntitlementService } from '../entitlement/entitlement.service.ts';
import { WalletService } from '../wallet/wallet.service.ts';
import { ProductNotFoundException } from '../product/product.error.ts';
import { SystemSettingKey } from '../../shared/constants/system-setting.constant.ts';
import { SystemSettingService } from '../system-setting/system-setting.service.ts';
import { splitAmount } from './order-split.ts';
import {
  CannotPurchaseOwnProductException,
  CommissionRateUnavailableException,
  EntitlementRevokedException,
  EntitlementStillActiveException,
  InsufficientBalanceException,
  OneTimeOfferAlreadyUsedException,
  OrderCustomerProfileNotFoundException,
  OrderIdempotencyKeyReusedException,
  OrderNotFoundException,
  OrderOperationTimeoutException,
  ProductNotPurchasableException,
  ProductOfferNotFoundException,
  PublisherProfileNotFoundException,
} from './order.error.ts';
import type {
  CreateOrderInputType,
  CreateOrderOutputType,
  GetMyOrdersInputType,
  GetMyOrdersOutputType,
  OfferSnapshotType,
  OrderOutputType,
} from './order.model.ts';
import { OrderRepo } from './order.repo.ts';
import type { OrderRow } from './order.repo.ts';

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    @Inject(OrderRepo) private readonly orderRepo: OrderRepo,
    @Inject(EntitlementService) private readonly entitlementService: EntitlementService,
    @Inject(TransactionService) private readonly transactionService: TransactionService,
    @Inject(SystemSettingService) private readonly systemSettingService: SystemSettingService,
    @Inject(ProductLockRepository) private readonly productLockRepo: ProductLockRepository,
    @Inject(WalletService) private readonly walletService: WalletService,
  ) {}

  // ---- Commission ----

  private async readCommissionRateBps(): Promise<number> {
    try {
      const { rateBps } = await this.systemSettingService.get(
        SystemSettingKey.COMMISSION_RATE_BPS,
      );
      return rateBps;
    } catch (error) {
      // Only an unconfigured or unparseable setting becomes 503. A lock timeout or a
      // dropped connection has to keep its own shape: create() maps those, and turning
      // one into an HttpException here short-circuits that mapping and points the
      // operator at a SystemSetting row that is perfectly fine.
      if (isPrismaError(error)) {
        throw error;
      }
      this.logger.error(
        `Commission rate unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw CommissionRateUnavailableException;
    }
  }

  // ---- Buy (US1, US2) ----

  async create(input: {
    data: CreateOrderInputType;
    idempotencyKey: string;
    customerId: string;
  }): Promise<CreateOrderOutputType> {
    const { data, idempotencyKey, customerId } = input;

    // Checked before any lock so a replayed key never reaches the balance.
    const claimed = await this.orderRepo.findByIdempotencyKey({ customerId, idempotencyKey });
    if (claimed) {
      return this.resolveReplay(claimed, data.productOfferId, customerId);
    }

    try {
      return await this.createInTransaction(input);
    } catch (error) {
      // A concurrent request carrying this key commits the Order this one was told did not
      // exist yet, and the loser rarely fails on the key itself: it usually trips a
      // business rule first, or times out on a lock the winner holds. An Order for this
      // key means the documented idempotent answer, not the failure this attempt hit.
      const concurrent = await this.orderRepo.findByIdempotencyKey({
        customerId,
        idempotencyKey,
      });
      if (concurrent) {
        return this.resolveReplay(concurrent, data.productOfferId, customerId);
      }

      if (error instanceof HttpException) {
        throw error;
      }
      if (isTransactionTimeoutPrismaError(error)) {
        this.logger.error(
          `Order create timed out waiting for a row lock customerId=${customerId} ` +
            `productOfferId=${data.productOfferId}`,
        );
        throw OrderOperationTimeoutException;
      }
      if (isUniqueConstraintPrismaError(error)) {
        // The probe above already looked for the row this key would have, so reaching here
        // means the constraint fired for something else entirely.
        this.logger.error(
          `Order create hit a unique constraint with no Order to replay customerId=${customerId}`,
        );
      }
      throw error;
    }
  }

  // Everything a purchase touches lives in this one transaction: the balance, the Order
  // and the Entitlement either all commit or none do (FR-002).
  @Transactional()
  private async createInTransaction({
    data,
    idempotencyKey,
    customerId,
  }: {
    data: CreateOrderInputType;
    idempotencyKey: string;
    customerId: string;
  }): Promise<CreateOrderOutputType> {
    const { productOfferId } = data;

    // Locks run Product -> ProductOffer -> Profile -> Entitlement, the order every other
    // module uses, so these transactions queue instead of deadlocking.
    const productId = await this.orderRepo.findOfferProductId(productOfferId);
    if (!productId) {
      throw ProductOfferNotFoundException;
    }

    const product = await this.productLockRepo.lockProduct(productId);
    if (!product) {
      throw ProductNotFoundException;
    }
    if (product.status !== ProductStatus.ACTIVE) {
      this.logger.warn(
        `Order rejected: Error.ProductNotPurchasable productId=${productId} status=${product.status}`,
      );
      throw ProductNotPurchasableException;
    }

    // Blocking a Publisher never moves their Products off ACTIVE, so without this a
    // customer holding an old productOfferId could still buy and the sale would credit a
    // blocked seller's wallet. The Marketplace already hides these Products
    // (marketplace-product.repo.ts), so this only closes the direct-purchase path.
    if (!product.publisherActive) {
      this.logger.warn(
        `Order rejected: publisher not active productId=${productId} publisherUserId=${product.publisherUserId}`,
      );
      throw ProductNotPurchasableException;
    }

    // Rejected before any wallet is locked: a purchase that cannot succeed should not hold
    // locks. The Publisher is only known once the Product is locked, so this is the
    // earliest point it can run. It is also what guarantees the two wallets below are
    // always distinct rows.
    if (product.publisherUserId === customerId) {
      throw CannotPurchaseOwnProductException;
    }

    // Re-read under lock: the publisher may have replaced the price list in between.
    const offer = await this.orderRepo.lockOfferForUpdate(productOfferId, productId);
    if (!offer) {
      throw ProductOfferNotFoundException;
    }

    // Read inside the transaction and never cached: a cache would let a purchase settle at
    // a rate the Admin has already retired. A missing setting rejects the order; falling
    // back to a constant would reintroduce the code-level rate spec 009 removed.
    const rateBps = await this.readCommissionRateBps();
    const { commissionAmount, publisherAmount } = splitAmount(offer.priceAmount, rateBps);

    // The Publisher's row joins the lock only when they are owed something; skipping a
    // lock inside an agreed order cannot deadlock. publisherUserId is still written to the
    // Order either way, because the column is NOT NULL.
    const { customer: profile, publisherExists } = await this.orderRepo.lockPurchaseProfiles({
      customerId,
      publisherUserId: publisherAmount > 0n ? product.publisherUserId : undefined,
    });
    if (!profile) {
      throw OrderCustomerProfileNotFoundException;
    }
    if (!publisherExists) {
      this.logger.error(
        `Order rejected: publisher has no Profile publisherUserId=${product.publisherUserId}`,
      );
      throw PublisherProfileNotFoundException;
    }

    // The Profile lock serializes this customer's purchases, so a request that lost the
    // race now sees the winner's Order instead of running a doomed transaction.
    const concurrent = await this.orderRepo.findByIdempotencyKey({ customerId, idempotencyKey });
    if (concurrent) {
      return this.resolveReplay(concurrent, productOfferId, customerId);
    }

    const now = product.transactionNow;
    const entitlement = await this.entitlementService.lockForPurchase({ customerId, productId });
    if (entitlement) {
      // Revoked first: activating a revoked Entitlement would break its own check
      // constraint and fail the purchase with a 500 instead of a reason (FR-010).
      if (entitlement.status === EntitlementStatus.REVOKED) {
        throw EntitlementRevokedException;
      }
      if (entitlement.expiresAt === null || entitlement.expiresAt.getTime() > now.getTime()) {
        throw EntitlementStillActiveException;
      }
      // One free or introductory offer per customer and Product, however many ONE_TIME
      // offers the publisher lists (FR-011).
      if (
        offer.type === ProductOfferType.ONE_TIME &&
        entitlement.oneTimePurchasedAt !== null
      ) {
        throw OneTimeOfferAlreadyUsedException;
      }
    }

    // TỔNG hai ví, không phải riêng ví mua hàng (spec 014 FR-008): ví bán hàng cũng tiêu
    // được, chỉ là tiêu sau.
    if (profile.balance + profile.earningBalance < offer.priceAmount) {
      throw InsufficientBalanceException;
    }

    // The Profile row is already locked and the balance already compared, so a guard that
    // still matches no row means the invariant is broken, not that the customer is short.
    const customerAfter = await this.orderRepo.debitTwoWallets({
      customerId,
      amount: offer.priceAmount,
    });
    if (customerAfter === null) {
      this.logger.error(
        `Order debit matched no Profile row customerId=${customerId} amount=${offer.priceAmount}`,
      );
      throw new Error('Order balance debit affected no row');
    }

    // Hiệu giữa số dư TRƯỚC (đọc lúc khoá dòng) và SAU cho biết mỗi ví đã góp bao nhiêu.
    // Một trong hai thường bằng 0 — đó là ca ví mua hàng đủ tiền, ca hay gặp nhất.
    const paidFromMain = profile.balance - customerAfter.balance;
    const paidFromEarning = profile.earningBalance - customerAfter.earningBalance;

    // After the balance check and the debit, never before: a purchase that fails because
    // the customer is short must not have touched the Publisher's wallet first.
    let publisherEarningAfter: bigint | null = null;
    if (publisherAmount > 0n) {
      // The row was locked above under a stricter predicate, so a guard that still
      // matches nothing means the invariant is broken, not that the Publisher is
      // missing. Same shape as the debit guard above.
      publisherEarningAfter = await this.orderRepo.creditPublisherBalance({
        publisherUserId: product.publisherUserId,
        amount: publisherAmount,
      });
      if (publisherEarningAfter === null) {
        this.logger.error(
          `Order publisher credit affected no row publisherUserId=${product.publisherUserId} amount=${publisherAmount}`,
        );
        throw new Error('Order publisher credit affected no row');
      }
    }

    const offerSnapshot: OfferSnapshotType = {
      schemaVersion: ORDER_OFFER_SNAPSHOT_SCHEMA_VERSION,
      offerType: offer.type,
      priceAmount: offer.priceAmount.toString(),
      durationDays: offer.durationDays,
    };

    const orderId = await this.orderRepo.createOrder({
      customerId,
      idempotencyKey,
      paidAt: now,
      totalAmount: offer.priceAmount,
      productId,
      productOfferId,
      offerSnapshot,
      publisherUserId: product.publisherUserId,
      commissionRateBps: rateBps,
      commissionAmount,
      publisherAmount,
    });

    // After createOrder, never before: all three entries point at the Order, and the id
    // only exists once the row is written. Everything here runs inside the same
    // transaction as the balance changes above, so the ledger and the balances either
    // both land or neither does.
    // Hai lời gọi, mỗi ví một bút toán. Chân nào bằng 0 thì recordPurchase bỏ qua, nên đơn
    // chỉ chạm một ví sinh ĐÚNG MỘT dòng (FR-011) và gói 0 đồng không sinh dòng nào —
    // không dòng rỗng nào đụng tới CHECK (amount > 0).
    await this.walletService.recordPurchase({
      userId: customerId,
      userWallet: UserWalletKind.MAIN,
      orderId,
      amount: paidFromMain,
      balanceAfter: customerAfter.balance,
    });
    await this.walletService.recordPurchase({
      userId: customerId,
      userWallet: UserWalletKind.EARNING,
      orderId,
      amount: paidFromEarning,
      balanceAfter: customerAfter.earningBalance,
    });
    if (publisherEarningAfter !== null) {
      await this.walletService.recordEarning({
        userId: product.publisherUserId,
        orderId,
        amount: publisherAmount,
        balanceAfter: publisherEarningAfter,
      });
    }
    // The Marketplace's cut, credited here rather than beside the Publisher credit above:
    // the entry has to carry the Order id, and the account row is a single row every
    // purchase contends for, so taking its lock last keeps the hot row held for less of
    // the transaction. The customer debit still runs first, which is the ordering that
    // matters — a purchase that fails for lack of funds must touch neither the Publisher
    // nor the Marketplace.
    await this.walletService.recordCommission({ orderId, amount: commissionAmount });

    await this.entitlementService.activateFromOrder({
      customerId,
      productId,
      orderId,
      productOfferId,
      offerType: offer.type,
      durationDays: offer.durationDays,
      now,
    });

    this.logger.log(
      `Order created orderId=${orderId} customerId=${customerId} productId=${productId} ` +
        `productOfferId=${productOfferId} totalAmount=${offer.priceAmount}`,
    );

    const row = await this.orderRepo.findOrderForCustomer({ orderId, customerId });
    if (!row) {
      this.logger.error(`Order disappeared right after it was written orderId=${orderId}`);
      throw new Error('Order not readable after write');
    }
    return this.withEntitlement(row, customerId);
  }

  // ---- Purchase history (US4) ----

  async listMine({
    customerId,
    query,
  }: {
    customerId: string;
    query: GetMyOrdersInputType;
  }): Promise<GetMyOrdersOutputType> {
    const { page, pageSize, skip, take } = getPagination(query);
    const { rows, totalItems } = await this.orderRepo.listMine({ customerId, skip, take });

    return {
      items: rows.map((row) => this.toOrderOutput(row)),
      totalItems,
      page,
      pageSize,
      totalPages: Math.ceil(totalItems / pageSize),
    };
  }

  // An Order of another customer answers the same way as one that never existed, so the
  // reply never reveals that someone else's Order has this id (FR-031).
  async findOne({
    orderId,
    customerId,
  }: {
    orderId: string;
    customerId: string;
  }): Promise<OrderOutputType> {
    const row = await this.orderRepo.findOrderForCustomer({ orderId, customerId });
    if (!row) {
      throw OrderNotFoundException;
    }
    return this.toOrderOutput(row);
  }

  // ---- Helpers ----

  // Same answer as the original purchase, or a refusal when the key was reused for a
  // different offer (FR-022).
  private async resolveReplay(
    order: OrderRow,
    productOfferId: string,
    customerId: string,
  ): Promise<CreateOrderOutputType> {
    if (order.productOfferId !== productOfferId) {
      this.logger.warn(`Idempotency key reused with a different offer orderId=${order.id}`);
      throw OrderIdempotencyKeyReusedException;
    }
    return this.withEntitlement(order, customerId);
  }

  // The entitlement block is read live, so a replay shows the access as it stands now
  // rather than as it stood when the Order was paid.
  private async withEntitlement(
    row: OrderRow,
    customerId: string,
  ): Promise<CreateOrderOutputType> {
    const productId = row.productId;
    const entitlement = await this.entitlementService.findSummaryForOrder({
      customerId,
      productId,
    });
    if (!entitlement) {
      this.logger.error(
        `Order has no Entitlement orderId=${row.id} customerId=${customerId} productId=${productId}`,
      );
      throw new Error('Order without an Entitlement');
    }

    return { ...this.toOrderOutput(row), entitlement };
  }

  // The purchase lives on the Order row itself; "item" is kept in the response because the
  // clients read it. "item.id" is the Order's own id and "unitPriceAmount" its total: one
  // Product per Order means nothing else they could hold.
  private toOrderOutput(row: OrderRow): OrderOutputType {
    return {
      id: row.id,
      status: row.status,
      totalAmount: row.totalAmount,
      paidAt: row.paidAt,
      createdAt: row.createdAt,
      commissionRateBps: row.commissionRateBps,
      commissionAmount: row.commissionAmount,
      publisherAmount: row.publisherAmount,
      item: {
        id: row.id,
        productId: row.productId,
        productOfferId: row.productOfferId,
        unitPriceAmount: row.totalAmount,
        offerSnapshot: row.offerSnapshot,
        product: row.Product,
      },
    };
  }
}

import { randomInt } from 'node:crypto';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DistributedLock } from '../../shared/decorators/distributed-lock.decorator.ts';
import { Transactional } from '../../shared/decorators/transactional.decorator.ts';
import { CACHE_PROVIDER } from '../../shared/infrastructure/cache/cache.interface.ts';
import type { CacheProvider } from '../../shared/infrastructure/cache/cache.interface.ts';
import { TransactionService } from '../../shared/services/transaction.service.ts';
import { isUniqueConstraintPrismaError } from '../../shared/utils/prisma.ts';
import { SystemSettingService } from '../system-setting/system-setting.service.ts';
import { WalletRepo } from '../wallet/wallet.repo.ts';
import { WalletService } from '../wallet/wallet.service.ts';
import type { SepayWebhookPayloadType } from './topup.model.ts';
import { TopUpRepo } from './topup.repo.ts';

const REFERENCE_CODE_LENGTH = 8;
const REFERENCE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_REFERENCE_CODE_RETRIES = 5;
const SEPAY_INCOMING_TRANSFER_TYPE = 'in';

// Quét TRÙNG LẮP bằng lookahead, không phải `match` thường: ngân hàng nối tiền tố vào mã
// mà không có dấu cách thì một lượt quét không trùng lắp chỉ thấy tám ký tự đầu và bỏ sót
// mã thật. Lớp ký tự chính là bảng chữ sinh mã, nên mọi chuỗi không thể là mã bị loại
// trước khi tốn một lượt đi database.
const REFERENCE_CODE_PATTERN = new RegExp(
  `(?=([${REFERENCE_CODE_ALPHABET}]{${REFERENCE_CODE_LENGTH}}))`,
  'g',
);

// Hồ sơ người nhận đã bị xoá mềm. Ném ra để huỷ cả việc đánh dấu CREDITED, rồi khoản tiền
// rơi về UNMATCHED cho quản trị viên xử lý tay.
const RECIPIENT_PROFILE_MISSING = new Error('Top-up recipient profile is missing');

@Injectable()
export class TopUpService {
  private readonly logger = new Logger(TopUpService.name);

  constructor(
    @Inject(TopUpRepo) private readonly topUpRepo: TopUpRepo,
    @Inject(CACHE_PROVIDER) private readonly cacheProvider: CacheProvider,
    @Inject(TransactionService) private readonly transactionService: TransactionService,
    @Inject(SystemSettingService) private readonly systemSettingService: SystemSettingService,
    @Inject(WalletService) private readonly walletService: WalletService,
    @Inject(WalletRepo) private readonly walletRepo: WalletRepo,
  ) {}

  async createTopUpRequest({ userId, amount }: { userId: string; amount: number }) {
    const bankTransferConfig = await this.getBankTransferConfig();
    const referenceCode = await this.createPendingRequestWithUniqueCode({
      userId,
      requestedAmount: BigInt(amount),
    });

    return {
      referenceCode,
      amount,
      ...bankTransferConfig,
      transferContent: referenceCode,
    };
  }

  // Read per request rather than at boot: an Admin changing the account must take effect
  // without a restart, which is the whole point of moving these out of the environment.
  private async getBankTransferConfig() {
    const [account, bank, holder] = await Promise.all([
      this.systemSettingService.get('SEPAY_BANK_ACCOUNT_NUMBER'),
      this.systemSettingService.get('SEPAY_BANK_NAME'),
      this.systemSettingService.get('SEPAY_BANK_ACCOUNT_HOLDER'),
    ]);
    const bankAccountNumber = account.value;
    const bankName = bank.value;
    const accountHolderName = holder.value;

    // The rows exist from the migration but start empty, so an unconfigured deployment is
    // a real state and must say so instead of handing the customer a blank account.
    if (!bankAccountNumber || !bankName || !accountHolderName) {
      this.logger.error('Sepay bank transfer configuration is incomplete');
      throw new ServiceUnavailableException('Error.SepayBankTransferNotConfigured');
    }

    return {
      bankAccountNumber,
      bankName,
      accountHolderName,
    };
  }

  private async createPendingRequestWithUniqueCode({
    userId,
    requestedAmount,
  }: {
    userId: string;
    requestedAmount: bigint;
  }): Promise<string> {
    for (let attempt = 0; attempt < MAX_REFERENCE_CODE_RETRIES; attempt++) {
      const referenceCode = this.buildReferenceCodeCandidate();
      try {
        await this.topUpRepo.createPendingRequest({ userId, referenceCode, requestedAmount });
        return referenceCode;
      } catch (error) {
        if (!isUniqueConstraintPrismaError(error)) {
          throw error;
        }
      }
    }
    throw new Error('Unable to generate a unique top-up reference code');
  }

  private buildReferenceCodeCandidate(): string {
    let code = '';
    for (let i = 0; i < REFERENCE_CODE_LENGTH; i++) {
      code += REFERENCE_CODE_ALPHABET[randomInt(REFERENCE_CODE_ALPHABET.length)];
    }
    return code;
  }

  @DistributedLock({
    useCase: 'topup_incoming_transaction',
    resource: (payload: SepayWebhookPayloadType) => payload.id,
  })
  async handleIncomingTransaction(payload: SepayWebhookPayloadType): Promise<void> {
    if (payload.transferType !== SEPAY_INCOMING_TRANSFER_TYPE) {
      return;
    }

    // Số tiền phải dương. Một giá trị âm lọt qua đây sẽ TRỪ số dư mà không để lại bút toán
    // nào, vì tầng ghi sổ coi mọi biến động không dương là không có gì để ghi.
    const receivedAmount = BigInt(payload.transferAmount);
    if (receivedAmount <= 0n) {
      this.logger.error(`Ignored a Sepay transaction with a non-positive amount: ${payload.id}`);
      return;
    }

    const existing = await this.topUpRepo.findByProviderTransactionId(payload.id);
    if (existing) {
      return;
    }

    const matched = await this.findPendingRequestInContent(payload.content);

    if (matched?.userId) {
      const credited = await this.creditMatched({
        topUpTransactionId: matched.id,
        userId: matched.userId,
        receivedAmount,
        providerTransactionId: payload.id,
        rawContent: payload.content,
      });
      if (credited) {
        return;
      }
    }

    await this.createUnmatchedOnce({
      receivedAmount,
      providerTransactionId: payload.id,
      rawContent: payload.content,
    });
  }

  private async creditMatched(input: {
    topUpTransactionId: string;
    userId: string;
    receivedAmount: bigint;
    providerTransactionId: string;
    rawContent: string;
  }): Promise<boolean> {
    try {
      return await this.creditTopUp(input);
    } catch (error) {
      if (error !== RECIPIENT_PROFILE_MISSING) {
        throw error;
      }
      this.logger.error(
        `Top-up recipient profile is missing topUpTransactionId=${input.topUpTransactionId}`,
      );
      return false;
    }
  }

  // providerTransactionId là duy nhất: một lần giao hàng song song đã ghi dòng này rồi thì
  // đó là kết quả mong muốn, không phải lỗi để trả 500 và bắt Sepay gửi lại mãi.
  private async createUnmatchedOnce(input: {
    receivedAmount: bigint;
    providerTransactionId: string;
    rawContent: string;
  }): Promise<void> {
    try {
      await this.topUpRepo.createUnmatched(input);
    } catch (error) {
      if (!isUniqueConstraintPrismaError(error)) {
        throw error;
      }
    }
  }

  private findPendingRequestInContent(content: string) {
    const candidateCodes = [
      ...new Set(
        Array.from(content.toUpperCase().matchAll(REFERENCE_CODE_PATTERN), (match) => match[1]),
      ),
    ];

    if (candidateCodes.length === 0) {
      return null;
    }

    return this.topUpRepo.findPendingByReferenceCodes(candidateCodes);
  }

  @Transactional()
  private async creditTopUp({
    topUpTransactionId,
    userId,
    receivedAmount,
    providerTransactionId,
    rawContent,
  }: {
    topUpTransactionId: string;
    userId: string;
    receivedAmount: bigint;
    providerTransactionId: string;
    rawContent: string;
  }): Promise<boolean> {
    const result = await this.topUpRepo.tryMarkCredited({
      topUpTransactionId,
      receivedAmount,
      providerTransactionId,
      rawContent,
    });

    if (result.count !== 1) {
      return false;
    }

    // WalletRepo, không phải một bản sao trong repo này: nó lọc deletedAt và trả null thay
    // vì ném, đúng kỷ luật mà mọi đường tiền khác đã dùng.
    const balanceAfter = await this.walletRepo.creditUserBalance({
      userId,
      amount: receivedAmount,
    });
    if (balanceAfter === null) {
      throw RECIPIENT_PROFILE_MISSING;
    }

    await this.walletService.recordTopUp({
      userId,
      topUpTransactionId,
      amount: receivedAmount,
      balanceAfter,
    });
    return true;
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { TopUpTransactionStatus } from '../../shared/constants/topup.constant.ts';
import { PrismaService } from '../../shared/services/prisma.service.ts';

@Injectable()
export class TopUpRepo {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  createPendingRequest({
    userId,
    referenceCode,
    requestedAmount,
  }: {
    userId: string;
    referenceCode: string;
    requestedAmount: bigint;
  }) {
    return this.prisma.topUpTransaction.create({
      data: {
        userId,
        referenceCode,
        requestedAmount,
        status: TopUpTransactionStatus.PENDING,
      },
      select: {
        id: true,
      },
    });
  }

  findByProviderTransactionId(providerTransactionId: string) {
    return this.prisma.topUpTransaction.findFirst({
      where: { providerTransactionId },
      select: { id: true },
    });
  }

  // Một truy vấn cho mọi mã ứng viên trong nội dung chuyển khoản, không phải mỗi mã một
  // lượt đi về database. Mã cũ nhất thắng khi có nhiều mã khớp, để kết quả không tuỳ ý.
  findPendingByReferenceCodes(referenceCodes: string[]) {
    return this.prisma.topUpTransaction.findFirst({
      where: {
        referenceCode: { in: referenceCodes },
        status: TopUpTransactionStatus.PENDING,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  tryMarkCredited({
    topUpTransactionId,
    receivedAmount,
    providerTransactionId,
    rawContent,
  }: {
    topUpTransactionId: string;
    receivedAmount: bigint;
    providerTransactionId: string;
    rawContent: string;
  }) {
    return this.prisma.topUpTransaction.updateMany({
      where: {
        id: topUpTransactionId,
        status: TopUpTransactionStatus.PENDING,
        providerTransactionId: null,
      },
      data: {
        status: TopUpTransactionStatus.CREDITED,
        receivedAmount,
        providerTransactionId,
        rawContent,
        creditedAt: new Date(),
      },
    });
  }

  createUnmatched({
    receivedAmount,
    providerTransactionId,
    rawContent,
  }: {
    receivedAmount: bigint;
    providerTransactionId: string;
    rawContent: string;
  }) {
    return this.prisma.topUpTransaction.create({
      data: {
        userId: null,
        requestedAmount: null,
        referenceCode: null,
        receivedAmount,
        providerTransactionId,
        rawContent,
        status: TopUpTransactionStatus.UNMATCHED,
      },
      select: { id: true },
    });
  }
}

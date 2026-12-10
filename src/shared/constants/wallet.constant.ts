// Loại biến động số dư. Thêm giá trị mới không đụng bản ghi đã có — nhưng ALTER TYPE phải
// nằm ở MIGRATION RIÊNG với chỗ dùng nó, vì Prisma bọc mỗi file trong một transaction và
// PostgreSQL không cho dùng giá trị enum vừa thêm trong cùng transaction.
export const WalletTransactionType = {
  TOPUP: 'TOPUP',
  PURCHASE: 'PURCHASE',
  EARNING: 'EARNING',
  COMMISSION: 'COMMISSION',
  ADMIN_GRANT: 'ADMIN_GRANT',
  ISSUED_CREDIT: 'ISSUED_CREDIT',
  WITHDRAWAL: 'WITHDRAWAL',
  WITHDRAWAL_REVERSAL: 'WITHDRAWAL_REVERSAL',
} as const;

export type WalletTransactionTypeValue =
  (typeof WalletTransactionType)[keyof typeof WalletTransactionType];

// Chiều luôn nhìn từ tài khoản ghi trên chính dòng đó: CREDIT là số dư của tài khoản ấy
// tăng. Một lần chuyển khoản vì thế để lại hai dòng ngược chiều nhau.
export const WalletDirection = {
  CREDIT: 'CREDIT',
  DEBIT: 'DEBIT',
} as const;

export type WalletDirectionValue = (typeof WalletDirection)[keyof typeof WalletDirection];

export const SystemAccountType = {
  PLATFORM_REVENUE: 'PLATFORM_REVENUE',
} as const;

export type SystemAccountTypeValue =
  (typeof SystemAccountType)[keyof typeof SystemAccountType];

// Ví nào của người dùng. KHÔNG suy được từ loại bút toán: một dòng EARNING ghi trước ngày
// tách ví thuộc MAIN, ghi sau thuộc EARNING — xem specs/014-wallet-split/research.md R2.
export const UserWalletKind = {
  MAIN: 'MAIN',
  EARNING: 'EARNING',
} as const;

export type UserWalletKindValue = (typeof UserWalletKind)[keyof typeof UserWalletKind];

// Phía tài khoản mà một dòng sổ cái chạm tới: hai ví của người dùng, hoặc ví sàn.
export type WalletEntryAccount = UserWalletKindValue | 'SYSTEM';

// Mười một tổ hợp hợp lệ, không hơn. Database đã ép đúng bảng này qua
// WalletTransaction_accountKind_check; bản sao ở đây được WalletRepo.insertEntry đọc để một
// tổ hợp sai bị bắt thành lỗi lập trình có tên, thay vì thành lỗi ràng buộc 500 từ Postgres.
//
// PURCHASE là loại DUY NHẤT hợp lệ ở cả hai ví — mua hàng trừ ví mua trước, thiếu thì trừ
// tiếp ví bán. ADMIN_GRANT/CREDIT khoá cứng vào MAIN: tiền tự phát hành không bao giờ chạm
// được ví rút ra được.
export const WALLET_ENTRY_SHAPES = [
  { type: WalletTransactionType.TOPUP, direction: WalletDirection.CREDIT, account: UserWalletKind.MAIN },
  { type: WalletTransactionType.ADMIN_GRANT, direction: WalletDirection.CREDIT, account: UserWalletKind.MAIN },
  { type: WalletTransactionType.PURCHASE, direction: WalletDirection.DEBIT, account: UserWalletKind.MAIN },
  { type: WalletTransactionType.PURCHASE, direction: WalletDirection.DEBIT, account: UserWalletKind.EARNING },
  { type: WalletTransactionType.EARNING, direction: WalletDirection.CREDIT, account: UserWalletKind.EARNING },
  { type: WalletTransactionType.WITHDRAWAL, direction: WalletDirection.DEBIT, account: UserWalletKind.EARNING },
  {
    type: WalletTransactionType.WITHDRAWAL_REVERSAL,
    direction: WalletDirection.CREDIT,
    account: UserWalletKind.EARNING,
  },
  { type: WalletTransactionType.COMMISSION, direction: WalletDirection.CREDIT, account: 'SYSTEM' },
  { type: WalletTransactionType.ISSUED_CREDIT, direction: WalletDirection.CREDIT, account: 'SYSTEM' },
  { type: WalletTransactionType.ADMIN_GRANT, direction: WalletDirection.DEBIT, account: 'SYSTEM' },
] as const;

export const WALLET_PAGE_SIZE_MAX = 100;

// Sổ cái toàn hệ thống cho quản trị viên.
export const LEDGER_PAGE_SIZE_MAX = 100;

// Một tổ hợp (loại, chiều, ví) có nằm trong bảng trên không.
export const isValidEntryShape = (input: {
  type: WalletTransactionTypeValue;
  direction: WalletDirectionValue;
  account: WalletEntryAccount;
}): boolean =>
  WALLET_ENTRY_SHAPES.some(
    (shape) =>
      shape.type === input.type &&
      shape.direction === input.direction &&
      shape.account === input.account,
  );

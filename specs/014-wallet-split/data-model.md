# Data Model: Tách ví mua hàng và ví bán hàng

**Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · **Ngày**: 2026-12-09

Một cột mới trên `Profile`, một cột mới trên `WalletTransaction`, một enum mới. Không bảng mới,
không khoá ngoại mới, không bảng nào bị xoá.

---

## Enum mới: `UserWalletKind`

```prisma
enum UserWalletKind {
  MAIN     // ví mua hàng — tiền nạp vào
  EARNING  // ví bán hàng — tiền kiếm được
}
```

Chỉ mô tả ví **của người dùng**. Ví sàn (`SystemAccount`) không nằm trong enum này: nó đã có
`SystemAccountType` riêng, và một dòng sổ cái thuộc ví sàn sẽ để `userWallet` rỗng.

---

## `Profile` — thêm một cột

| Cột | Kiểu | Mặc định | Ghi chú |
|---|---|---|---|
| `balance` | `BigInt` | 0 | **Không đổi tên, đổi nghĩa**: nay là ví mua hàng |
| `earningBalance` | `BigInt` | 0 | **MỚI** — ví bán hàng |

```sql
ALTER TABLE "Profile" ADD COLUMN "earningBalance" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_earningBalance_check"
  CHECK ("earningBalance" >= 0);
```

`Profile_balance_check` (`balance >= 0`) giữ nguyên. Hai ràng buộc độc lập — không có ràng buộc
nào nói về *tổng* hai ví, vì không bất biến nào cần tới tổng.

**Cột tồn tại cho mọi người dùng**, không riêng nhà phát hành (FR-036). Người chưa bán gì thì
luôn bằng 0. Đổi lại không chỗ đọc số dư nào phải rẽ nhánh theo loại tài khoản.

**Không có câu `UPDATE` nào dời tiền.** Mọi số dư cũ ở nguyên `balance` (FR-035, R6).

---

## `WalletTransaction` — thêm một cột

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `userWallet` | `UserWalletKind?` | **MỚI** — ví nào bị chạm. Rỗng khi và chỉ khi dòng thuộc ví sàn |
| `balanceAfter` | `BigInt` | **Không đổi kiểu, rõ nghĩa hơn**: số dư của **chính ví nói ở `userWallet`** |

Comment của `balanceAfter` trong `schema.prisma` phải sửa cho khớp. Câu cũ ("Số dư của tài khoản
ngay sau bút toán này") nay có hai nghĩa đọc được, và đọc nhầm là ghi sai số.

### Ràng buộc mới

```sql
-- Cặp đôi với index ở phần dưới. Nới cái này ra là lỗ COMMISSION trùng quay lại.
CONSTRAINT "WalletTransaction_userWallet_check" CHECK (
    ("userId" IS NOT NULL) = ("userWallet" IS NOT NULL)
)
```

### `WalletTransaction_accountKind_check` — viết lại, 9 → 11 tổ hợp

```sql
CHECK (
       (type = 'TOPUP'
            AND direction = 'CREDIT' AND "userWallet" = 'MAIN')
    OR (type = 'ADMIN_GRANT'
            AND direction = 'CREDIT' AND "userWallet" = 'MAIN')
    OR (type = 'PURCHASE'
            AND direction = 'DEBIT'  AND "userWallet" IN ('MAIN','EARNING'))
    OR (type = 'EARNING'
            AND direction = 'CREDIT' AND "userWallet" = 'EARNING')
    OR (type = 'WITHDRAWAL'
            AND direction = 'DEBIT'  AND "userWallet" = 'EARNING')
    OR (type = 'WITHDRAWAL_REVERSAL'
            AND direction = 'CREDIT' AND "userWallet" = 'EARNING')
    OR (type IN ('COMMISSION','ISSUED_CREDIT')
            AND direction = 'CREDIT' AND "systemAccount" IS NOT NULL)
    OR (type = 'ADMIN_GRANT'
            AND direction = 'DEBIT'  AND "systemAccount" IS NOT NULL)
)
```

Ba điều ràng buộc này gánh, không điều nào là trang trí:

1. **`PURCHASE` là loại duy nhất hợp lệ ở cả hai ví** — đó là FR-007 ở tầng dữ liệu.
2. **`ADMIN_GRANT`/CREDIT khoá cứng vào `MAIN`** — FR-028. Không đường code nào, kể cả đường
   viết sai về sau, cộng được tiền tự phát hành vào ví rút ra được.
3. **`EARNING`, `WITHDRAWAL`, `WITHDRAWAL_REVERSAL` khoá cứng vào `EARNING`** — tiền bán hàng
   chỉ vào một chỗ, và đơn rút tiền chỉ rút từ chỗ đó.

Nhánh người dùng kiểm `"userWallet" = ...` chứ không kiểm `"userId" IS NOT NULL`: ràng buộc cặp
đôi ở trên đã biến hai điều đó thành tương đương, nên viết theo `userWallet` ngắn hơn và nói
thẳng điều cần nói.

### `WalletTransaction_source_check` — KHÔNG đổi

Không loại bút toán nào mới, không cột chứng từ nào mới. Giữ nguyên.

### `WalletTransaction_actor_check` — KHÔNG đổi

Vẫn chỉ `ADMIN_GRANT` và `ISSUED_CREDIT` bắt buộc có người thao tác và lý do.

---

## Index — trước và sau

| Index | Trước | Sau |
|---|---|---|
| `WalletTransaction_order_type_key` | `UNIQUE (orderId, type) WHERE orderId IS NOT NULL` | **XOÁ**, thay bằng hai dòng dưới |
| `WalletTransaction_order_type_wallet_key` | — | `UNIQUE (orderId, type, userWallet) WHERE orderId IS NOT NULL AND userId IS NOT NULL` |
| `WalletTransaction_order_type_system_key` | — | `UNIQUE (orderId, type) WHERE orderId IS NOT NULL AND systemAccount IS NOT NULL` |
| `WalletTransaction_userId_createdAt_idx` | `(userId, createdAt DESC) WHERE userId IS NOT NULL` | `(userId, userWallet, createdAt DESC) WHERE userId IS NOT NULL` |
| `WalletTransaction_topUp_key` | | không đổi |
| `WalletTransaction_transfer_leg_key` | | không đổi |
| `WalletTransaction_withdrawal_type_key` | | không đổi |
| `WalletTransaction_systemAccount_createdAt_idx` | | không đổi |

Vì sao tách làm hai index thay vì thêm `userWallet` vào khoá cũ: xem [R1](./research.md#r1--chống-ghi-trùng-khi-một-đơn-sinh-hai-dòng-purchase).
Tóm tắt — dòng `COMMISSION` có `userWallet` rỗng, Postgres coi hai NULL là khác nhau, nên khoá
gộp sẽ **âm thầm** cho phép hai dòng `COMMISSION` của cùng một đơn.

---

## Bất biến của mô hình

1. Mỗi dòng sổ cái chạm **đúng một** tài khoản: ví `MAIN` của ai đó, ví `EARNING` của ai đó,
   hoặc ví sàn. (`WalletTransaction_account_check` cũ + `_userWallet_check` mới)
2. `userWallet` có giá trị ⟺ dòng đó thuộc người dùng.
3. `balanceAfter` là số dư của đúng cái ví mà `userWallet` chỉ tới.
4. Mỗi đơn hàng có nhiều nhất: 1 `PURCHASE` ở `MAIN`, 1 `PURCHASE` ở `EARNING`, 1 `EARNING`,
   1 `COMMISSION`.
5. Không ví nào âm, ở mọi đường ghi.
6. Tiền tự phát hành không bao giờ chạm được ví `EARNING` của người dùng.
7. `tiền mặt + tự phát hành = Σ balance + Σ earningBalance + ví sàn`.

---

## Thứ tự migration — bảy bước, không đổi thứ tự được

| # | Bước | Vì sao phải ở đúng chỗ này |
|---|---|---|
| 1 | Chặn nếu còn đơn rút `PENDING`/`APPROVED` (`RAISE EXCEPTION`) | Phải là việc **đầu tiên**: dừng ở đây thì chưa gì bị đổi, `migrate deploy` hỏng nghĩa là container cũ vẫn chạy ([R5](./research.md#r5--chốt-chặn-deploy-khi-còn-đơn-rút-treo)) |
| 2 | `CREATE TYPE "UserWalletKind"` | Cột ở bước 3 cần kiểu này |
| 3 | Thêm `Profile.earningBalance` + CHECK không âm | Độc lập với sổ cái, làm sớm cho gọn |
| 4 | Thêm `WalletTransaction.userWallet` (cho phép NULL, chưa ràng buộc) | Chưa ràng buộc được: dữ liệu cũ đang rỗng hết |
| 5 | `UPDATE ... SET "userWallet" = 'MAIN' WHERE "userId" IS NOT NULL` | Backfill **trước** khi ràng buộc, nếu không bước 6 nổ trên chính dữ liệu cũ |
| 6 | Thêm `_userWallet_check`, viết lại `_accountKind_check` | Giờ mới đúng trên toàn bảng |
| 7 | Xoá index cũ, tạo hai index mới + đổi index lọc | Cuối cùng: index duy nhất chỉ dựng được khi dữ liệu đã sạch |

Bước 5 là **câu `UPDATE` duy nhất chạm dữ liệu**, và nó chỉ điền nhãn — không dời một đồng nào.

**Chạy lại**: chốt chặn là bảng `_prisma_migrations` — `migrate deploy` không chạy lại một
migration đã áp. **Không** phải tính idempotent ở từng câu lệnh: `ADD COLUMN`, `CREATE TYPE` và
nhất là `ADD CONSTRAINT` (không có dạng `IF NOT EXISTS`) sẽ nổ nếu bị ép chạy lại bằng tay. Và
bước 1 **không** cứu được lần chạy thứ hai: để qua được lần đầu thì hàng đợi đơn rút đã sạch,
nên lần sau nó đếm ra 0 và cho đi tiếp. Ai định chạy tay lại thì phải dọn tay trước.

---

## Những thứ KHÔNG đổi

- `Order`, `Entitlement`, `WithdrawalRequest`, `SystemAccount`, `TopUpTransaction`: không cột
  nào, không ràng buộc nào.
- `OrderStatus` vẫn đúng một giá trị `PAID` — không làm hoàn tiền (spec, Out of Scope).
- `WalletTransactionType`: **không thêm loại nào**. Tám loại hiện có là đủ; cái thay đổi là ví
  nào nhận, không phải loại nào tồn tại.
- Không bảng mới ⇒ không khoá ngoại mới ⇒ chu trình khoá của luồng mua hàng không đổi
  ([R3](./research.md#r3--trừ-hai-ví-trong-một-câu-lệnh)).

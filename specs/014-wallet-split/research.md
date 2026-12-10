# Research: Tách ví mua hàng và ví bán hàng

**Spec**: [spec.md](./spec.md) · **Ngày**: 2026-12-09

Mười câu hỏi phải trả lời trước khi thiết kế. Bốn câu đầu là xương sống; sáu câu sau là những
chỗ đã cắn repo này ít nhất một lần rồi.

---

## R1 — Chống ghi trùng khi một đơn sinh HAI dòng `PURCHASE`

**Vấn đề**: sổ cái đang có `CREATE UNIQUE INDEX ... ("orderId", type) WHERE "orderId" IS NOT NULL`
— đúng một bút toán mỗi loại cho mỗi đơn. Sau khi mua hàng trừ được hai ví (FR-007), một đơn
hợp lệ sinh hai dòng `PURCHASE`. Index hiện tại từ chối dòng thứ hai.

Cách hiển nhiên là thêm `userWallet` vào khoá. Nhưng dòng `COMMISSION` thuộc ví sàn nên
`userWallet` là NULL, mà Postgres mặc định coi hai NULL là **khác nhau** → khoá mới cho phép hai
dòng `COMMISSION` của cùng một đơn sống cạnh nhau. Đó là ràng buộc chống nhân đôi tiền sàn khi
chạy lại migration; mất nó là mất im lặng, không truy vấn nào báo.

**Quyết định**: **hai index bộ phận**, không dùng `NULLS NOT DISTINCT`.

```sql
-- Dòng của người dùng: userWallet LUÔN có giá trị, nên không NULL nào lọt vào khoá.
CREATE UNIQUE INDEX "WalletTransaction_order_type_wallet_key"
ON "WalletTransaction" ("orderId", type, "userWallet")
WHERE "orderId" IS NOT NULL AND "userId" IS NOT NULL;

-- Dòng của ví sàn: userWallet KHÔNG nằm trong khoá, nên bẫy NULL không tồn tại.
CREATE UNIQUE INDEX "WalletTransaction_order_type_system_key"
ON "WalletTransaction" ("orderId", type)
WHERE "orderId" IS NOT NULL AND "systemAccount" IS NOT NULL;
```

**Rationale**: tách hai phía ra thì mỗi index chỉ nhìn những dòng mà khoá của nó không bao giờ
chứa NULL. Chặn `COMMISSION` trùng mạnh y như trước, chặn `PURCHASE` trùng theo từng ví, và
**không còn phụ thuộc phiên bản Postgres** — đây là điểm đổi hẳn cục diện.

**Đã kiểm, không phải đoán** (chạy được với docker tắt):

```
$ npx prisma validate --schema <bản nháp>
The schema ... is valid 🚀

$ npx prisma migrate diff --from-empty --to-schema <bản nháp> --script
CREATE UNIQUE INDEX "WalletTransaction_order_type_wallet_key" ON "WalletTransaction"("orderId", "type", "userWallet") WHERE ("orderId" IS NOT NULL AND "userId" IS NOT NULL);
CREATE UNIQUE INDEX "WalletTransaction_order_type_system_key" ON "WalletTransaction"("orderId", "type") WHERE ("orderId" IS NOT NULL AND "systemAccount" IS NOT NULL);
```

Prisma 7.10.1 chấp nhận `where` tham chiếu cột **không nằm trong khoá** (`userId`,
`systemAccount`) — điều chưa index bộ phận nào trong repo này từng làm. Sinh ra đúng SQL mong
muốn, nên không có drift giữa `schema.prisma` và migration, tránh đúng vấn đề đã ghi ở
`prisma-schema-drift`.

**Ràng buộc đi kèm, bắt buộc**: index thứ nhất chỉ kín khi `userWallet` **luôn có giá trị** trên
mọi dòng của người dùng. Phải ép bằng CHECK (R2). Hai thứ này là một cặp — nới CHECK ra là lỗ
`COMMISSION` trùng quay lại qua cửa index phía người dùng.

**Alternatives considered**:
- `NULLS NOT DISTINCT` trên một index gộp: cần PG ≥ 15, mà phiên bản Cloud SQL chưa ai kiểm.
  Thêm một điều kiện deploy không cần thiết.
- Index biểu thức `COALESCE("userWallet",'SYSTEM')`: chạy mọi phiên bản, nhưng Prisma không mô
  tả được biểu thức trong `@@unique` → phải viết tay trong migration và chịu drift vĩnh viễn.
- Đặt loại bút toán riêng cho chân ví bán (`PURCHASE_FROM_EARNING`): giữ khoá cũ nguyên vẹn,
  nhưng nhét thông tin "ví nào" vào tên loại, đúng thứ R2 kết luận là không được làm.

---

## R2 — Vì sao `userWallet` phải là cột, không được suy từ `type`

**Quyết định**: thêm `WalletTransaction.userWallet` kiểu enum `UserWalletKind` (`MAIN` |
`EARNING`), NULL **đúng khi và chỉ khi** dòng đó thuộc ví sàn.

```sql
CONSTRAINT "WalletTransaction_userWallet_check" CHECK (
    ("userId" IS NOT NULL) = ("userWallet" IS NOT NULL)
)
```

**Rationale**: sau quyết định bỏ chuyển đổi dữ liệu (spec, phiên 2026-12-09), **mọi dòng
`EARNING` ghi trước ngày tách ví đều thuộc ví mua hàng**, còn mọi dòng `EARNING` sau đó thuộc ví
bán hàng. Cùng một `type`, hai ví khác nhau. Suy từ `type` là sổ cái nói dối về chính lịch sử
production đang có.

`type` cũng không còn xác định được ví ở chiều ngược lại: `PURCHASE` hợp lệ ở **cả hai** ví.

**Backfill**: một câu `UPDATE ... SET "userWallet" = 'MAIN' WHERE "userId" IS NOT NULL` — không
tính toán gì, vì mọi đồng cũ đều ở ví mua hàng. Chỉ sau khi backfill xong mới thêm CHECK, nếu
không câu lệnh thêm ràng buộc sẽ nổ trên chính dữ liệu cũ.

---

## R3 — Trừ hai ví trong MỘT câu lệnh

**Vấn đề**: FR-007 trừ ví mua trước, thiếu thì trừ tiếp ví bán. Làm hai câu `UPDATE` là mở ra
một khoảnh khắc ví mua đã bị trừ mà ví bán chưa — và FR-009 cấm để lại nửa giao dịch.

**Quyết định**: một câu `$queryRaw` duy nhất, số học nằm trong SQL.

```sql
UPDATE "Profile"
   SET balance          = balance - LEAST(balance, $amount),
       "earningBalance" = "earningBalance" - ($amount - LEAST(balance, $amount))
 WHERE "userId" = $userId
   AND "deletedAt" IS NULL
   AND balance + "earningBalance" >= $amount
RETURNING balance, "earningBalance"
```

**Rationale**: `prisma.profile.updateManyAndReturn` (cách `debitBalance` hiện tại đang dùng)
không biểu diễn được số học giữa **hai cột của cùng một dòng** — `decrement` chỉ nhận hằng số.
Nên chỗ này buộc phải xuống raw. Đổi lại được tính nguyên tử miễn phí: một câu lệnh thì không
có trạng thái trung gian nào tồn tại.

Mệnh đề `balance + "earningBalance" >= $amount` là chốt chặn FR-008 ở tầng dữ liệu; khớp 0 dòng
nghĩa là không đủ tiền, đúng khuôn `debitBalance` hiện tại đang dùng để phân biệt "thiếu tiền"
với "bất biến vỡ".

**Không sinh thứ tự khoá mới**: hai ví nằm trên **cùng một dòng `Profile`** đã được
`lockPurchaseProfiles` khoá sẵn. Đây là phần lãi của việc chọn thêm cột thay vì bảng riêng —
chu trình khoá của luồng mua không đổi một chút nào, nên không có nguy cơ lặp lại deadlock
40P01 mà `grantToUser` từng gây ra.

`lockPurchaseProfiles` phải `SELECT` thêm `p."earningBalance"`, vì số dư **trước** khi trừ là
thứ duy nhất cho biết mỗi ví đã góp bao nhiêu (xem R4).

---

## R4 — Bẫy số tiền 0 khi ghi sổ

**Vấn đề**: biết trừ bao nhiêu từ mỗi ví thì mới ghi được bút toán:

```
fromMain    = balanceTrước − balanceSau
fromEarning = earningTrước − earningSau
```

Ca **phổ biến nhất** là ví mua hàng đủ tiền → `fromEarning = 0`. Mà sổ cái có
`CONSTRAINT "WalletTransaction_amount_check" CHECK (amount > 0)`.

**Đính chính sau khi đọc code (2026-12-09)**: `WalletService.isNoop` đã nuốt sẵn `amount === 0`,
nên đi qua service thì KHÔNG nổ 500 — nó chỉ không ghi gì, đúng điều ta muốn. Lỗi 500 chỉ xảy ra
nếu ai đó ghi thẳng qua `repo.insertEntry`. Bản đầu của mục này nói quá.

**Quyết định**: ghi mỗi chân **có điều kiện `> 0`**. Một ví bị chạm → đúng một dòng (FR-011);
hai ví bị chạm → hai dòng (FR-010).

Cùng một chốt chặn đó phủ luôn ca gói 0 đồng: cả hai chân bằng 0 → không dòng nào, đúng hành vi
hiện tại mà spec 011 đã kiểm.

---

## R5 — Chốt chặn deploy khi còn đơn rút treo

**Vấn đề** (FR-040): tiền của đơn `PENDING`/`APPROVED` đã bị trừ khỏi `balance` lúc tạo đơn.
Sau khi tách ví, đường từ chối và đường tự huỷ hoàn tiền về `earningBalance` → tiền nạp biến
thành tiền rút được, đúng cái lỗ spec này sinh ra để bịt.

**Quyết định**: chặn ngay trong migration, không để thành một dòng trong runbook mà người ta có
thể quên.

```sql
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM "WithdrawalRequest"
   WHERE status IN ('PENDING','APPROVED');
  IF n > 0 THEN
    RAISE EXCEPTION 'Còn % đơn rút tiền PENDING/APPROVED. Xử lý hết rồi hãy deploy.', n;
  END IF;
END $$;
```

**Rationale**: `migrate deploy` chạy trước khi thay container (Nguyên tắc III), nên migration
dừng = deploy dừng = app cũ vẫn chạy. Hỏng an toàn, không hỏng nửa chừng.

**Alternatives considered**: kiểm bằng tay theo runbook — đúng loại việc mà
`master-key-outage` đã chứng minh là sẽ bị quên.

---

## R6 — Hai ví, không chuyển đồng nào

**Quyết định**: `Profile.earningBalance BIGINT NOT NULL DEFAULT 0` + `CHECK >= 0`. Không câu
`UPDATE` nào dời tiền. Toàn bộ số dư cũ ở nguyên `balance`.

**Rationale**: chủ repo chốt 2026-12-09 — dữ liệu giai đoạn này gần như toàn bộ là dữ liệu thử,
phần tiền bán hàng thật chỉ ~13.400đ của 3 đơn ngày 27/11. Không dời gì thì không có cách nào
làm lệch tiền, và FR-038 (tổng không đổi) đúng một cách hiển nhiên chứ không cần chứng minh.

Đây cũng là thứ làm R2 trở thành bắt buộc: chính vì không dời nên dòng `EARNING` cũ mãi mãi
thuộc ví `MAIN`.

---

## R7 — Bảng tổ hợp hợp lệ sau khi tách

`WalletTransaction_accountKind_check` hiện liệt kê 9 tổ hợp `(type, direction, phía)`. Sau khi
tách, phía `USER` chẻ đôi và `PURCHASE` được phép ở cả hai ví → **11 tổ hợp**:

| Loại | Chiều | Ví |
|---|---|---|
| `TOPUP` | CREDIT | MAIN |
| `ADMIN_GRANT` | CREDIT | MAIN |
| `PURCHASE` | DEBIT | MAIN |
| `PURCHASE` | DEBIT | EARNING |
| `EARNING` | CREDIT | EARNING |
| `WITHDRAWAL` | DEBIT | EARNING |
| `WITHDRAWAL_REVERSAL` | CREDIT | EARNING |
| `COMMISSION` | CREDIT | ví sàn |
| `ISSUED_CREDIT` | CREDIT | ví sàn |
| `ADMIN_GRANT` | DEBIT | ví sàn |

(10 dòng bảng, 11 tổ hợp: `ADMIN_GRANT` xuất hiện hai lần — hai chân của một lần chuyển khoản.)

**Quyết định**: `ADMIN_GRANT`/CREDIT khoá cứng vào `MAIN` ngay trong CHECK. Đó là cách FR-028
được thi hành ở tầng dữ liệu chứ không phải ở tầng kiểm tra — không đường code nào, kể cả đường
viết sai về sau, cộng được tiền tự phát hành vào ví rút được.

Bản sao TypeScript ở `shared/constants/wallet.constant.ts` (`WALLET_ENTRY_SHAPES`) phải đổi
`account: 'USER' | 'SYSTEM'` thành ba giá trị, giữ đúng vai trò cũ: bắt tổ hợp sai thành lỗi lập
trình có tên thay vì lỗi ràng buộc 500 từ Postgres.

---

## R8 — Lọc lịch sử ví

**Quyết định** (FR-029): một danh sách chung, thêm tham số lọc `wallet` không bắt buộc; bỏ trống
thì trả cả hai ví. Phân trang tính trên tập đã lọc.

Index `WalletTransaction_userId_createdAt_idx` đổi thành `("userId", "userWallet", "createdAt" DESC)`
với cùng mệnh đề `WHERE "userId" IS NOT NULL`. Cột lọc đứng trước cột sắp xếp — truy vấn không
lọc vẫn dùng được index này vì `userId` vẫn là cột dẫn đầu, chỉ là quét rộng hơn một bậc. Với
quy mô hiện tại (vài chục bút toán) chuyện đó không đo được.

---

## R9 — Đối soát sau khi tách

Đẳng thức dòng tiền đổi từ `tiền mặt + tự phát hành = nợ người dùng + ví sàn` thành:

```
tiền mặt + tự phát hành = ví mua + ví bán + ví sàn
```

Phép đối soát "số dư khớp lịch sử" (`wallet.model.ts`, `totalIn − totalOut` phải bằng `balance`)
phải tách theo từng ví: cộng dồn các dòng `userWallet = 'MAIN'` so với `Profile.balance`, cộng
dồn `userWallet = 'EARNING'` so với `Profile.earningBalance`.

**Vì sao nó đúng dù không chuyển đổi dữ liệu**: migration không dời đồng nào và không sinh bút
toán nào, nên cả hai vế của cả hai phép cộng đều không đổi. Ví bán hàng bắt đầu từ 0 và có 0
dòng lịch sử — khớp.

---

## R10 — Test chạy được ở đâu

`config.ts` gọi `process.exit(1)` khi thiếu biến môi trường bắt buộc, nên một file test **chạm
tới service** sẽ giết cả file trên CI (CI không có `.env`). Đã đo ở spec 012 và ghi lại ở
`spec-must-mock-system-constant`.

**Quyết định**: giữ đúng cách spec 012/013 đã làm — test chỉ import schema thuần thì commit;
test import service thì để local và chặn bằng `.gitignore`. Không đổi chiến lược trong spec này.

**Một hạn chế phải nói thẳng**: docker đang tắt trên máy này, nên **chưa chứng minh được**
migration áp sạch trên database rỗng (Nguyên tắc III). Đó là cổng của bước `/speckit-implement`,
không phải của Phase 0 — nhưng là cổng **bắt buộc**, không được bỏ qua: `docker-build-cron-conflict`
đã ghi lại rằng "build local PASS" không chứng minh được gì cả.

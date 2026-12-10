# Quickstart: kiểm chứng tách ví mua hàng / ví bán hàng

**Spec**: [spec.md](./spec.md) · **Contract**: [contracts/wallet-split-api.md](./contracts/wallet-split-api.md) · **Ngày**: 2026-12-09

Mười lăm phép kiểm. Mỗi phép nói rõ nó chứng minh yêu cầu nào — không phép nào ở đây chỉ để cho
đẹp danh sách.

---

## Chuẩn bị

```bash
npm run compose-up                 # Postgres 17 cục bộ — KHÔNG trỏ Cloud SQL
npm run prisma:generate
npm run prisma:migrate:deploy
npm run seed:roles && npm run seed:permissions
```

⚠️ **Hai cái bẫy đã cắn repo này rồi**:

1. `.env` có `POSTGRES_HOST` trỏ Cloud SQL trong khi `DATABASE_URL` trỏ docker cục bộ. Trước khi
   chạy bất cứ phép kiểm nào, **xác nhận đang nói chuyện với database cục bộ**.
2. `npm run start:dev` (tsx) **không emit decorator metadata**, nên DTO không được validate.
   Mọi phép kiểm chạm tới validate đầu vào (phép 12) **phải chạy trên bản dựng thật**:
   `npm run build && node dist/main`.

---

## Nhóm A — Lên mô hình (US4)

### A1. Migration tự dừng khi còn đơn rút treo — FR-040

Tạo một `WithdrawalRequest` trạng thái `PENDING`, rồi chạy `prisma migrate deploy`.

**Mong đợi**: migration **thất bại** với câu thông báo nêu đích danh số đơn còn treo. Kiểm tiếp:
`Profile` **chưa** có cột `earningBalance` — dừng ở bước 1 nghĩa là chưa gì bị đổi.

### A2. Lên mô hình không dời đồng nào — FR-035, FR-036, FR-037, SC-002, SC-003

Ghi lại `SELECT "userId", balance FROM "Profile"` và tổng toàn hệ thống **trước** khi chạy. Xử
hết đơn treo, chạy lại migration.

**Mong đợi**: từng `balance` trùng khít giá trị cũ · mọi `earningBalance` = 0 · tổng toàn hệ
thống không đổi một đồng · `SELECT count(*) FROM "WalletTransaction"` **không tăng**.

### A3. Nhãn ví của dữ liệu cũ — FR-023

**Mong đợi**: `SELECT count(*) FROM "WalletTransaction" WHERE "userId" IS NOT NULL AND "userWallet" <> 'MAIN'`
trả về **0**. Kể cả các dòng `EARNING` cũ — đó chính là lý do `userWallet` phải là cột chứ không
suy từ `type`.

### A4. Chạy lại không đổi gì — FR-039

Chạy `migrate deploy` lần nữa. **Mong đợi**: báo đã cập nhật, số dư và số bút toán không đổi.

---

## Nhóm B — Mua hàng (US2)

Dựng một người mua có ví mua 30.000đ, ví bán 100.000đ (ví bán nạp bằng cách cho họ bán được một
đơn ở phép B4, hoặc chèn thẳng ở môi trường kiểm thử).

### B1. Chỉ chạm ví mua → ĐÚNG MỘT dòng — FR-011

Ví mua 100.000đ, ví bán 100.000đ, mua sản phẩm giá 50.000đ.

**Mong đợi**: ví mua còn 50.000đ · **ví bán không đổi** · sổ cái có **đúng một** dòng `PURCHASE`
cho đơn này, `userWallet = 'MAIN'`.

> Đây là phép kiểm **quan trọng nhất của nhóm B**. Nếu code ghi vô điều kiện hai dòng, chân ví
> bán sẽ mang `amount = 0` và đụng `CHECK (amount > 0)` → ca thường gặp nhất thành lỗi 500.

### B2. Tràn sang ví bán → HAI dòng — FR-007, FR-010

Ví mua 30.000đ, ví bán 100.000đ, mua sản phẩm giá 50.000đ.

**Mong đợi**: ví mua = 0 · ví bán = 80.000đ · **hai** dòng `PURCHASE` cùng `orderId`: một
`MAIN` 30.000đ, một `EARNING` 20.000đ · mỗi dòng mang `balanceAfter` của **chính ví đó**.

### B3. Thiếu tiền → không ví nào bị trừ — FR-008, FR-009

Ví mua 10.000đ, ví bán 10.000đ, mua sản phẩm giá 50.000đ.

**Mong đợi**: bị từ chối · **cả hai ví y nguyên** · không dòng sổ cái nào · không `Order` nào.
Rồi mua sản phẩm giá đúng 20.000đ → thành công, chứng minh chốt chặn so với **tổng**.

### B4. Người bán nhận tiền vào ví bán — FR-013

**Mong đợi**: `earningBalance` của người bán tăng đúng `publisherAmount` · `balance` của họ
**không đổi** · dòng `EARNING` có `userWallet = 'EARNING'`.

### B5. Gửi lại yêu cầu mua, đơn chạm hai ví — FR-012

Lặp lại B2 với cùng `idempotencyKey`.

**Mong đợi**: trả về đúng đơn cũ · không ví nào bị trừ lần hai · vẫn đúng hai dòng `PURCHASE`,
không phải bốn.

### B6. Gói 0 đồng — Edge case

**Mong đợi**: mua được, **không dòng sổ cái nào** được sinh ra. Cùng một chốt chặn `> 0` với B1.

---

## Nhóm C — Rút tiền (US1, US5)

### C1. Chỉ có tiền nạp thì không rút được, ở mọi số tiền — SC-001, FR-015

Tài khoản nhà phát hành nạp 500.000đ, chưa bán gì. Thử tạo đơn rút 1.000đ, 100.000đ, 500.000đ.

**Mong đợi**: **cả ba** đều bị từ chối vì ví bán hàng không đủ · `balance` vẫn 500.000đ ·
không `WithdrawalRequest` nào được tạo. Đây là phép đo trực tiếp lý do spec này tồn tại.

### C2. Rút đúng phần kiếm được — FR-015, FR-016

Ví mua 500.000đ, ví bán 300.000đ, tạo đơn rút 300.000đ.

**Mong đợi**: tạo được · ví bán = 0 · **ví mua vẫn nguyên 500.000đ** · response trả
`earningBalanceAfter`, **không còn** trường `balanceAfter`.

### C3. Từ chối và tự huỷ hoàn về ví bán — FR-017, FR-018

Quản trị viên từ chối đơn ở C2; lặp lại với đường nhà phát hành tự huỷ.

**Mong đợi**: cả hai đường hoàn **vào ví bán hàng** · ví mua không đổi · dòng
`WITHDRAWAL_REVERSAL` có `userWallet = 'EARNING'`.

### C4. Tài khoản bị khoá — FR-019, FR-020

Đặt `PublisherAccountStatus = BLOCKED` cho một nhà phát hành còn tiền ở ví bán.

**Mong đợi**: tạo đơn rút → **403 với lý do cụ thể**, không đồng nào bị trừ. Đơn **đã tạo từ
trước** vẫn duyệt/từ chối được bình thường.

---

## Nhóm D — Ràng buộc và đối soát

### D1. Tiền tự phát hành không chạm được ví bán — FR-028

Quản trị viên cộng tiền cho một nhà phát hành.

**Mong đợi**: vào **ví mua hàng** · ví bán không đổi · số rút được **không tăng**. Thử chèn
thẳng một dòng `ADMIN_GRANT`/`CREDIT` với `userWallet = 'EARNING'` bằng SQL → **database từ
chối**, không phải tầng ứng dụng từ chối.

### D2. Tổ hợp sai bị chặn ở tầng dữ liệu — FR-027

Chèn thẳng bằng SQL: `TOPUP` vào `EARNING` · `EARNING` vào `MAIN` · `WITHDRAWAL` vào `MAIN` ·
dòng người dùng với `userWallet` rỗng · dòng ví sàn có `userWallet`.

**Mong đợi**: **cả năm** đều bị `WalletTransaction_accountKind_check` hoặc `_userWallet_check`
từ chối.

### D3. `COMMISSION` trùng vẫn bị chặn — FR-026

Chèn dòng `COMMISSION` thứ hai cho một `orderId` đã có.

**Mong đợi**: **bị từ chối** bởi `WalletTransaction_order_type_system_key`.

> Đây là phép kiểm bảo vệ cái bẫy đã suýt lọt: nếu ai đó gộp hai index thành
> `UNIQUE (orderId, type, userWallet)`, phép này sẽ **âm thầm đi qua** vì Postgres coi hai NULL
> là khác nhau. Không có phép kiểm này thì không ai biết.

### D4. Lọc lịch sử theo ví — FR-029

Người dùng có biến động ở cả hai ví, gọi `GET /wallet-transactions?wallet=EARNING`.

**Mong đợi**: chỉ dòng ví bán · `totalPages` tính trên tập đã lọc · bỏ trống `wallet` → cả hai
ví · `wallet=SAI` → **422**, không phải 500. *(Phép này chạy trên `dist`, xem phần Chuẩn bị.)*

### D5. Đối soát theo từng ví — FR-043, FR-044, FR-045

**Mong đợi**: `balanced: true` · cộng dồn dòng `MAIN` = `balance` của từng người · cộng dồn dòng
`EARNING` = `earningBalance` · đẳng thức `tiền mặt + tự phát hành = ví mua + ví bán + ví sàn`
đúng · 0 dòng bất thường. Cố ý làm lệch một ví → báo đúng **đích danh ví đó**.

### D6. Không ví nào âm khi chạy đồng thời — SC-007, FR-006

Bắn song song: 5 lệnh mua cùng lúc với tổng vượt quá hai ví · 1 lệnh mua và 1 lệnh tạo đơn rút
cùng lúc trên cùng tài khoản.

**Mong đợi**: không `balance` hay `earningBalance` nào âm · lệnh thua nhận câu trả lời **nghiệp
vụ** (thiếu tiền), không phải lỗi hệ thống · tổng tiền toàn hệ thống vẫn cân.

---

## Trước khi mở PR

- `npm run lint` · `npm test` · `npm run build` đều xanh (Nguyên tắc IV).
- **Migration áp sạch trên database RỖNG** (Nguyên tắc III) — `docker build` xanh không chứng
  minh được điều này, phải chạy riêng.
- Test import service để **local**, chặn bằng `.gitignore`; test chỉ import schema thuần thì
  commit được. `config.ts` gọi `process.exit(1)` khi thiếu `.env` nên test chạm service sẽ giết
  cả file trên CI.

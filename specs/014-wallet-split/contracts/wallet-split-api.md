# API Contract: Tách ví mua hàng và ví bán hàng

**Spec**: [spec.md](../spec.md) · **Ngày**: 2026-12-09

**Không có route mới.** Toàn bộ thay đổi là thêm trường, thêm một tham số lọc, và đổi nghĩa của
hai trường sẵn có. Hệ quả theo Nguyên tắc II của constitution: **không phải seed permission**,
nên không có rủi ro 403 sau deploy như mấy lần trước.

Quy ước dưới đây: **MỚI** = trường chưa từng có · **ĐỔI NGHĨA** = tên giữ nguyên, ý nghĩa khác ·
*(không đổi)* = liệt kê để đối chiếu.

---

## 1. `GET /profiles/me` — hồ sơ của chính mình

**Đổi**: thêm một trường.

```jsonc
{
  "balance": 500000,          // ĐỔI NGHĨA: nay là ví MUA HÀNG, không còn là toàn bộ tiền
  "earningBalance": 300000,   // MỚI: ví BÁN HÀNG
  // ... các trường hồ sơ khác, không đổi
}
```

- Kiểu `number`, **không phải chuỗi** — bám đúng `balance` hiện có (`zBigIntAsNumber`), không
  phải `zBigIntAsString` như bên sổ cái. Lệch kiểu giữa hai trường cùng một response là thứ
  phía giao diện sẽ vấp.
- Người chưa từng bán hàng: `earningBalance: 0`, không phải `null`, không phải thiếu trường
  (FR-033).
- ⚠️ **Phá ngầm phía giao diện**: giao diện cũ đọc `balance` làm "số dư của bạn" sẽ hiển thị
  **thiếu** tiền của nhà phát hành mà không báo lỗi gì. Đây là lý do FR-042 bắt buộc báo trước
  khi deploy.

---

## 2. `GET /wallet-transactions` — lịch sử ví của chính mình

**Đổi**: thêm một trường mỗi dòng, thêm một tham số lọc.

### Query

| Tham số | Kiểu | Bắt buộc | Ghi chú |
|---|---|---|---|
| `page` | int ≥ 1 | không | *(không đổi)* |
| `limit` | int ≤ 100 | không | *(không đổi)* |
| `wallet` | `MAIN` \| `EARNING` | **không** | **MỚI** — bỏ trống thì trả cả hai ví |

### Response

```jsonc
{
  "items": [
    {
      "userWallet": "EARNING",   // MỚI — ví nào bị chạm
      "balanceAfter": "300000",  // ĐỔI NGHĨA: số dư của ĐÚNG ví nói ở userWallet
      "type": "EARNING",
      "direction": "CREDIT",
      "amount": "300000",
      "orderId": "…", "topUpTransactionId": null, "note": null, "createdAt": "…"
    }
  ],
  "totalItems": 12, "page": 1, "pageSize": 10, "totalPages": 2
}
```

- **Phân trang tính trên tập đã lọc** (FR-029). Lọc sau khi phân trang là sai: một trang chỉ
  nhìn thấy một phần dữ liệu.
- `userWallet` **luôn có giá trị** ở đây. Route này lọc theo `userId` nên dòng của ví sàn
  (`COMMISSION`, `ISSUED_CREDIT`) không bao giờ lọt vào — tính chất đã có từ spec 011, không đổi.
- `wallet` sai giá trị → **422**, theo khuôn validate hiện có, không phải 500.

### Một đơn hàng, hai dòng

Khi đơn trừ cả hai ví, lịch sử có **hai** dòng `PURCHASE` cùng `orderId`, khác `userWallet`,
mỗi dòng mang số tiền lấy từ chính ví đó (FR-010). Đã chốt là **không gộp** khi hiển thị.
Khi đơn chỉ trừ một ví thì chỉ có **một** dòng (FR-011) — không có dòng 0 đồng.

---

## 3. `POST /withdrawals` — nhà phát hành tạo đơn rút tiền

**Đổi**: nguồn tiền, tên một trường trả về, và một lỗi mới.

```jsonc
// Response 201
{
  "earningBalanceAfter": "0",   // ĐỔI TÊN (trước: "balanceAfter") — số dư ví BÁN HÀNG
  // ... các trường đơn rút, không đổi
}
```

Vì sao đổi tên: sau khi tách, một trường tên `balanceAfter` trong response rút tiền sẽ bị đọc
thành "số dư của bạn" (FR-021). Đổi tên là chỗ duy nhất buộc phía giao diện phải nhìn lại.

### Lỗi

| Tình huống | Mã | Ghi chú |
|---|---|---|
| Ví **bán hàng** không đủ | 422 | *(không đổi mã)* — nay kiểm `earningBalance`, **không** kiểm tổng hai ví |
| Dưới ngưỡng rút tối thiểu | 422 | *(không đổi)* — ngưỡng nay đo trên ví bán hàng |
| Chưa hết thời gian chờ giữa hai đơn | 422 | *(không đổi)* |
| **Tài khoản nhà phát hành đang bị khoá** | **403** | **MỚI** (FR-019) — lý do cụ thể, không phải lỗi chung |

Người chỉ có tiền nạp, chưa bán được gì: luôn rơi vào "ví bán hàng không đủ", ở **mọi** số tiền.
Đó là SC-001 đo trực tiếp qua API này.

---

## 4. `GET /withdrawals/me`, `GET /withdrawals/:id`, `POST /withdrawals/:id/cancel`

**Đổi**: cùng một việc đổi tên `balanceAfter` → `earningBalanceAfter` ở chỗ nào có trả.
Đường tự huỷ hoàn tiền **về ví bán hàng** (FR-018).

---

## 5. `POST /admin/withdrawals/:id/reject` — quản trị viên từ chối

**Đổi**: tiền hoàn **về ví bán hàng** (FR-017), và trường trả về đổi tên như trên.
Việc tài khoản bị khoá **không** chặn đường này (FR-020) — khoá chỉ chặn tạo đơn mới.

---

## 6. `GET /admin/users/:userId/wallet` — quản trị viên xem ví một người

**Đổi**: một số dư thành hai.

```jsonc
{
  "balance": "500000",         // ĐỔI NGHĨA: ví mua hàng
  "earningBalance": "300000",  // MỚI: ví bán hàng
  "totalBalance": "800000",    // MỚI: tổng hai ví — xem ghi chú dưới bảng
  "sources": { /* phân tách theo nguồn, không đổi */ },
  "transactions": [ /* mỗi dòng nay có userWallet */ ]
}
```

Kiểu `string` ở đây, không phải `number` — bám đúng quy ước sẵn có của nhánh sổ cái
(`zBigIntAsString`). Khác với `/profiles/me` ở mục 1, và đó là chủ ý, không phải nhầm.

`totalBalance` không thừa: phần `breakdown` bên dưới gộp bút toán của **cả hai ví**, nên bất
biến tự cân của bảng là `totalIn − totalOut = totalBalance`, **không phải** `= balance`. Thiếu
con số này thì màn hình dùng để quyết định chi tiền không còn kiểm chứng được.

---

## 7. `GET /admin/wallet-transactions` — sổ cái toàn hệ thống

**Đổi**: mỗi dòng có thêm `userWallet` (rỗng với dòng của ví sàn). Bộ lọc **không** thêm tham số
`wallet` — FR-029 chỉ yêu cầu cho lịch sử của chính người dùng, thêm cho admin là làm trước nhu
cầu (Nguyên tắc VI).

---

## 8. `GET /admin/wallet-transactions/reconciliation` — bảng đối soát

**Đổi**: tính theo từng ví.

```jsonc
{
  "cashIn": "36000",
  "issuedCredit": "15994000",
  "userDebtMain": "…",      // MỚI — tổng ví mua hàng
  "userDebtEarning": "…",   // MỚI — tổng ví bán hàng
  "systemBalance": "…",
  "balanced": true          // cashIn + issuedCredit == userDebtMain + userDebtEarning + systemBalance
}
```

Phép kiểm "số dư khớp lịch sử" cũng tách đôi: cộng dồn dòng `MAIN` so với `balance`, cộng dồn
dòng `EARNING` so với `earningBalance`. Ví nào lệch thì **chỉ đích danh ví đó**, giữ đúng hành
vi spec 013 đã có (FR-043, FR-044).

---

## 9. `POST /orders` — mua sản phẩm

**Hình dạng request và response KHÔNG đổi.** Hành vi đổi:

- Chốt chặn "không đủ tiền" so với **tổng hai ví** (FR-008) → người trước đây bị từ chối nay có
  thể mua được. Không ca nào ngược lại.
- Trừ ví mua hàng trước, phần thiếu trừ tiếp ví bán hàng (FR-007).
- Thất bại vì thiếu tiền: **không ví nào bị trừ** (FR-009), mã lỗi không đổi.
- Gửi lại cùng yêu cầu: không trừ lần hai, không nhân đôi dòng nào, kể cả đơn chạm hai ví
  (FR-012).

---

## 10. `GET /publisher-earnings`, `GET /publisher-earnings/summary`

**KHÔNG đổi.** Con số ở đây là **tổng tích luỹ từ trước tới nay**, cộng dồn mọi đơn đã bán và
không bao giờ giảm; ví bán hàng là **số dư hiện tại**. Hai thứ đo hai đại lượng khác nhau và
không yêu cầu phải khớp (FR-034, chốt 2026-12-09).

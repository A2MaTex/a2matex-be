# Implementation Plan: Tách ví mua hàng và ví bán hàng

**Branch**: `feat/wallet-split` (chưa tạo — spec đang nằm trên `staging`) | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/014-wallet-split/spec.md`

## Summary

Chẻ `Profile.balance` làm hai ví trên **cùng một dòng**: ví mua hàng (tiền nạp, tiêu được,
không rút được) và ví bán hàng (tiền kiếm được, tiêu được **và** rút được). Đóng cửa "nạp tiền
rồi rút ra thành tiền mặt" mà spec 012/013 đã vô tình mở khi đưa đường rút tiền lên production.

**Hai cột, một enum, không bảng mới.** Phần khó không nằm ở schema mà ở ba chỗ:

1. Một đơn hàng giờ có thể sinh **hai** dòng `PURCHASE`, đụng thẳng `UNIQUE (orderId, type)`.
   Lối ra là **hai index bộ phận** thay vì một khoá gộp — vừa chặn `PURCHASE` trùng theo từng
   ví, vừa giữ nguyên sức chặn `COMMISSION` trùng, và **không phụ thuộc phiên bản Postgres**.
   Đã kiểm bằng `prisma validate` + `migrate diff` chứ không phải suy đoán ([R1](./research.md)).
2. Trừ hai ví phải nằm trong **một câu lệnh** — `updateManyAndReturn` không biểu diễn được số
   học giữa hai cột, nên chỗ này xuống raw SQL và được tính nguyên tử miễn phí ([R3](./research.md)).
3. Ca **phổ biến nhất** (ví mua đủ tiền) có chân ví bán bằng 0, mà sổ cái có `CHECK (amount > 0)`.
   Ghi vô điều kiện hai dòng là biến ca thường gặp nhất thành lỗi 500 ([R4](./research.md)).

**Không chuyển đổi dữ liệu.** Chủ repo chốt 2026-12-09: số dư cũ ở nguyên ví mua hàng, ví bán
hàng khởi tạo 0. Migration chỉ điền nhãn, không dời một đồng nào — nên FR-038 (tổng không đổi)
đúng hiển nhiên thay vì phải chứng minh.

## Technical Context

**Language/Version**: TypeScript trên Node 24, NestJS 11, ESM

**Primary Dependencies**: `@nestjs/common`, `nestjs-zod`, `zod` v4, Prisma 7.10.1

**Storage**: PostgreSQL 17. **1 migration**: 2 cột, 1 enum, 2 ràng buộc mới, 1 ràng buộc viết
lại, 3 index đổi.

**Testing**: vitest. Test **chỉ import schema thuần** thì commit được; test import service để
local và chặn bằng `.gitignore` — `config.ts` gọi `process.exit(1)` khi thiếu `.env` nên test
chạm service sẽ giết cả file trên CI. Không đổi chiến lược của spec 012/013 ([R10](./research.md)).

**Target Platform**: Linux container, deploy khi merge vào `staging`

**Project Type**: Web service (REST API đơn khối)

**Performance Goals**: không có mục tiêu riêng. Production hiện có vài chục bút toán; index lọc
theo ví là để đúng chứ không phải để nhanh.

**Constraints**:
- Trừ hai ví + ghi sổ + tạo đơn phải cùng một transaction (đã có `@Transactional`)
- Không sinh thứ tự khoá mới — hai ví ở cùng dòng `Profile` đã khoá sẵn ([R3](./research.md))
- Không tình huống nghiệp vụ nào được thành lỗi hệ thống (bẫy `amount > 0` ở [R4](./research.md))
- `migrate deploy` phải **tự dừng** nếu còn đơn rút treo ([R5](./research.md))

**Scale/Scope**: 0 route mới, 1 migration, ~17 file sửa. Không file nào bị xoá.

**Không còn `NEEDS CLARIFICATION` nào.** Câu duy nhất còn treo sau `/speckit-clarify` — phiên
bản Postgres trên Cloud SQL — đã **tan** chứ không phải được trả lời: thiết kế hai index bộ phận
không cần `NULLS NOT DISTINCT` nên không còn sàn phiên bản nào để kiểm.

## Constitution Check

*GATE: phải qua trước Phase 0. Kiểm lại sau Phase 1.*

| Nguyên tắc | Đánh giá | Kết quả |
|---|---|---|
| **I — Zod ở mọi ranh giới** | Một tham số đầu vào mới duy nhất: `wallet` ở lịch sử ví, enum hai giá trị, không bắt buộc → giá trị sai ra 422 chứ không 500. Không số tiền nào do người gọi nhập nên không gặp lại bẫy trần BIGINT. | **PASS** |
| **II — Route nào, Permission nào** | **Không route mới nào.** Chỉ thêm trường, thêm một tham số lọc, đổi tên hai trường trả về. Không phải seed permission, không có rủi ro 403 sau deploy. | **PASS** (không áp dụng) |
| **III — Migration đi trước** | 1 migration viết tay, `--create-only`, commit cùng PR. Thứ tự 7 bước ở [data-model.md](./data-model.md) là bắt buộc. **Cổng "áp sạch trên DB rỗng" CHƯA chạy được** — docker đang tắt trên máy này. | **PASS có điều kiện** — xem gate 2 |
| **IV — Cổng chất lượng** | lint + test + build phải xanh trước khi build image. | **PASS** |
| **V — Quyết định rõ ràng** | 9 quyết định chốt trực tiếp với chủ repo (7 ở phiên 2026-12-08, 2 ở `/speckit-clarify`), cộng một quyết định **đảo chiều** được ghi rõ là đảo chứ không sửa lặng. 0 `[NEEDS CLARIFICATION]`. | **PASS** |
| **VI — YAGNI** | Không module mới, không service mới, không bảng mới, không loại bút toán mới. Dùng lại `WalletRepo`, `WalletService`, `OrderRepo`, `WithdrawalRepo`. Cố tình **không** thêm bộ lọc ví cho sổ cái admin vì không yêu cầu nào cần. | **PASS** |

**Kết luận gate 1**: qua. Không mục nào phải ghi ở Complexity Tracking.

### Kiểm lại sau Phase 1 (gate 2)

- **III — một điều kiện phải trả, không được quên.** Phase 1 không dựng được database nên chưa
  chứng minh migration áp sạch trên DB rỗng. Đây là **cổng bắt buộc của `/speckit-implement`**,
  không phải việc nên làm: `docker-build-cron-conflict` đã ghi lại rằng "build local PASS" không
  chứng minh được gì cả. Nếu bước đó trượt thì thiết kế migration phải quay lại, không được vá tạm.
- **I — một ngoại lệ có chủ ý, ghi ra để khỏi bị tưởng là nhầm.** `/profiles/me` trả số dư kiểu
  `number`, còn nhánh sổ cái trả kiểu `string`. Trường mới `earningBalance` **bám theo hàng xóm
  của nó** ở từng response chứ không thống nhất toàn hệ thống — thống nhất lúc này là đổi kiểu
  một trường đang chạy, tức là phá hợp đồng phía giao diện ngoài phạm vi spec.
- **VI — phát sinh một chỗ đáng ghi.** `debitBalance` trong `order.repo.ts` sẽ **biến mất** chứ
  không sống song song với hàm trừ hai ví. Hai đường trừ tiền cùng tồn tại là đúng loại thứ sẽ
  bị gọi nhầm.
- Không phát sinh vi phạm mới nào ở Phase 1.

## Project Structure

### Documentation (this feature)

```text
specs/014-wallet-split/
├── plan.md              # File này
├── spec.md              # Đã có — 45 FR, 7 SC, 5 câu clarify
├── research.md          # Phase 0 — 10 câu hỏi
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1 — 15 phép kiểm
├── contracts/
│   └── wallet-split-api.md
├── checklists/
│   └── requirements.md  # Đã có — 16/16
└── tasks.md             # /speckit-tasks sinh ra, KHÔNG phải file này
```

### Source Code (repository root)

```text
prisma/
├── schema.prisma                               # SỬA — 2 cột, 1 enum, 3 index
└── migrations/<ts>_split_user_wallets/
    └── migration.sql                           # MỚI — 7 bước, bước 1 là chốt chặn deploy

src/routes/order/
├── order.service.ts                            # SỬA — chốt chặn theo TỔNG hai ví, ghi sổ có điều kiện > 0
└── order.repo.ts                               # SỬA — khoá đọc thêm earningBalance; debitBalance → trừ hai ví bằng raw SQL

src/routes/wallet/
├── wallet.service.ts                           # SỬA — mọi hàm ghi sổ nhận/áp userWallet
├── wallet.repo.ts                              # SỬA — insertEntry + 5 chỗ đọc/ghi `balance` (136,154,171,189,258)
├── wallet.model.ts                             # SỬA — output + userWallet, input + wallet, đối soát 2 số
├── wallet.dto.ts                               # SỬA — DTO tương ứng
└── admin-wallet.service.ts                     # SỬA — ví một người trả 2 số, đối soát theo ví

src/routes/withdrawal/
├── withdrawal.service.ts                       # SỬA — trừ ví bán, tự huỷ hoàn ví bán, chặn khi BLOCKED
├── withdrawal.repo.ts                          # SỬA — khoá đọc thêm earningBalance
├── withdrawal.model.ts                         # SỬA — balanceAfter → earningBalanceAfter
├── withdrawal.dto.ts                           # SỬA
└── admin-withdrawal.service.ts                 # SỬA — từ chối hoàn về ví bán

src/routes/profile/
├── profile.model.ts                            # SỬA — thêm earningBalance vào output
└── profile.repo.ts                             # SỬA — select thêm cột

src/entities/
├── wallet-transaction.model.ts                 # SỬA — schema cho UserWalletKind
└── profile.model.ts                            # SỬA — thêm earningBalance

src/shared/constants/wallet.constant.ts         # SỬA — WALLET_ENTRY_SHAPES: 9 → 11 tổ hợp, 3 phía
docs/deployment-runbook.md                      # SỬA — mục deploy spec 014
```

**Structure Decision**: không dựng gì mới. Mỗi thay đổi nằm trong đúng module đã sở hữu miền dữ
liệu đó — luồng trừ tiền ở `order/`, ghi sổ ở `wallet/`, rút tiền ở `withdrawal/`. Cột mới đặt
trên `Profile` thay vì bảng riêng là quyết định **kiến trúc**, không phải tiện tay: luồng mua
hàng đang khoá đúng một dòng `Profile`, thêm bảng là thêm một dòng phải khoá, tức thêm một thứ
tự khoá phải giữ đúng — mà deadlock 40P01 đã cắn repo này một lần ở `grantToUser`.

Hai chỗ đáng chú ý trong danh sách trên:

- `order.repo.ts` là nơi **duy nhất trong code ứng dụng** xuống raw SQL mới, vì Prisma không
  biểu diễn được `LEAST(balance, $amount)` giữa hai cột cùng dòng. (Migration cũng có một khối
  raw khác thường với repo này: `DO $$ ... RAISE EXCEPTION` ở bước 1 — chưa migration nào trong
  repo từng raise.)
- `shared/constants/wallet.constant.ts` phải đổi cùng nhịp với `accountKind_check` trong
  migration. Bản TypeScript là bản sao của ràng buộc database, giữ nguyên vai trò cũ: bắt tổ hợp
  sai thành lỗi lập trình **có tên** thay vì lỗi ràng buộc 500 từ Postgres. Lệch hai bản là có
  một tổ hợp lọt tầng ứng dụng rồi chết ở tầng dưới.

## Complexity Tracking

Không có vi phạm nào cần biện minh. Bảng để trống có chủ ý.

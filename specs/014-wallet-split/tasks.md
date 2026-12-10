---

description: "Danh sách việc — Tách ví mua hàng và ví bán hàng"
---

# Tasks: Tách ví mua hàng và ví bán hàng

**Input**: Design documents từ `/specs/014-wallet-split/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/wallet-split-api.md](./contracts/wallet-split-api.md),
[quickstart.md](./quickstart.md)

**Tests**: **CÓ**. Tách hai nhóm — test **chỉ import schema** thì **commit**; test **import
service** thì chặn bằng `.gitignore` (research R10). `config.ts` gọi `process.exit(1)` khi thiếu
`.env` nên test chạm service sẽ giết cả file trên CI.

**Organization**: nhóm theo user story.

## Format: `[ID] [P?] [Story] Mô tả`

---

## Phase 1: Setup

- [ ] T001 Tạo nhánh `feat/wallet-split` từ `staging`, đưa cả thư mục `specs/014-wallet-split/` vào đó (hiện đang untracked trên `staging`)
- [X] T002 Chạy `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --config prisma7.config.ts` và xác nhận in `No difference detected` **trước khi sửa gì** — có drift sẵn thì phải xử lý trước, không gộp vào spec này
- [X] T003 Thêm vào `.gitignore`. **Pattern đã đổi so với lúc viết task**: dùng `*.local.spec.ts` thay vì `*wallet-split*.spec.ts` — pattern cũ bắt nhầm luôn test schema thuần (thứ PHẢI được commit)
- [X] T004 Bật database cục bộ: `npm run compose-up`, rồi **xác nhận `DATABASE_URL` trỏ docker cục bộ chứ không phải Cloud SQL** — `.env` có `POSTGRES_HOST` trỏ Cloud SQL, hai biến này đã gây nhầm một lần

---

## Phase 2: Foundational (chặn mọi user story)

**⚠️ Không user story nào bắt đầu được trước khi xong phase này.**

- [X] T005 Sửa `prisma/schema.prisma`: thêm `enum UserWalletKind { MAIN EARNING }`; thêm `Profile.earningBalance BigInt @default(0)`; thêm `WalletTransaction.userWallet UserWalletKind?`; sửa comment cột `balanceAfter` thành "Số dư của **ví nói ở `userWallet`** ngay sau bút toán này"
- [X] T006 Trong `prisma/schema.prisma`, **xoá** `@@unique([orderId, type], map: "WalletTransaction_order_type_key", ...)` và thay bằng đúng hai dòng của research R1: `@@unique([orderId, type, userWallet], map: "WalletTransaction_order_type_wallet_key", where: raw("(\"orderId\" IS NOT NULL AND \"userId\" IS NOT NULL)"))` và `@@unique([orderId, type], map: "WalletTransaction_order_type_system_key", where: raw("(\"orderId\" IS NOT NULL AND \"systemAccount\" IS NOT NULL)"))`
- [X] T007 Trong `prisma/schema.prisma`, đổi index lọc `@@index([userId, createdAt(sort: Desc)])` thành `@@index([userId, userWallet, createdAt(sort: Desc)])`, giữ nguyên `where: raw("(\"userId\" IS NOT NULL)")`
- [X] T008 Tạo migration bằng `npx prisma migrate dev --create-only --name split_user_wallets`, rồi **viết tay lại `migration.sql`** theo đúng 7 bước và đúng thứ tự ở [data-model.md](./data-model.md) §"Thứ tự migration". Bước 1 là khối `DO $$ ... RAISE EXCEPTION` đếm `WithdrawalRequest` trạng thái `PENDING`/`APPROVED` (research R5) — **phải là câu lệnh đầu tiên của file**
- [X] T009 Trong cùng `migration.sql`, viết lại `WalletTransaction_accountKind_check` theo bảng 11 tổ hợp ở [data-model.md](./data-model.md), và thêm `WalletTransaction_userWallet_check CHECK (("userId" IS NOT NULL) = ("userWallet" IS NOT NULL))` — hai thứ này là **một cặp** với index ở T006; nới một cái là lỗ `COMMISSION` trùng quay lại
- [X] T010 ⚠️ **CỔNG BẮT BUỘC** — áp migration lên một database **rỗng** (`docker compose down -v` rồi `up`, `prisma migrate deploy`) và xác nhận chạy sạch từ migration đầu tiên tới migration mới. Nguyên tắc III. `docker build` xanh **không** chứng minh được điều này
- [X] T011 [P] Sửa `src/shared/constants/wallet.constant.ts`: `WALLET_ENTRY_SHAPES` từ 9 lên **11** tổ hợp, trường `account` từ `'USER' | 'SYSTEM'` thành ba giá trị (`'MAIN' | 'EARNING' | 'SYSTEM'`), và `isValidEntryShape` nhận theo ba giá trị đó. Bảng phải khớp **từng dòng** với `accountKind_check` ở T009
- [X] T012 [P] Sửa `src/entities/wallet-transaction.model.ts`: thêm `UserWalletKindSchema = z.enum(['MAIN','EARNING'])` và trường `userWallet` (nullable) vào `WalletTransaction`
- [X] T013 [P] Sửa `src/entities/profile.model.ts`: thêm `earningBalance: z.bigint()` cạnh `balance` (dòng 20)
- [X] T014 Sửa `src/routes/wallet/wallet.repo.ts` → `insertEntry`: nhận và ghi `userWallet`; `isValidEntryShape` gọi với ba giá trị thay vì suy từ `input.userId ? 'USER' : 'SYSTEM'`
- [X] T015 Sửa `src/routes/wallet/wallet.service.ts`: mọi hàm ghi sổ (`recordPurchase`, `recordEarning`, `recordTopUp`, `recordWithdrawal`, `recordWithdrawalReversal`, `grantToUser`) truyền `userWallet` đúng theo bảng 11 tổ hợp. `recordPurchase` **nhận `userWallet` từ lời gọi** vì nó hợp lệ ở cả hai ví; các hàm còn lại khoá cứng một giá trị
- [X] T016 [P] Viết test schema thuần cho `WALLET_ENTRY_SHAPES` trong `src/shared/constants/test/wallet-shapes.spec.ts`: 11 tổ hợp hợp lệ đều `true`, và ít nhất 5 tổ hợp sai ở quickstart D2 đều `false`. **Test này commit được** (không import service)

**Checkpoint**: schema, ràng buộc, index và đường ghi sổ đã sẵn sàng. Chưa hành vi nào đổi.

---

## Phase 3: User Story 1 — Nhà phát hành chỉ rút được phần mình kiếm được (P1) 🎯 MVP

**Goal**: tiền bán hàng vào ví bán hàng, và đơn rút tiền chỉ rút từ đó. Đóng cửa "nạp rồi rút".

**Independent Test**: nạp 500.000đ cho một nhà phát hành chưa bán gì → tạo đơn rút ở **mọi** số
tiền đều bị từ chối, dù số dư hiển thị là 500.000đ (quickstart C1 = SC-001).

- [X] T017 [US1] Sửa `src/routes/order/order.repo.ts` → `creditPublisherBalance`: cộng vào `earningBalance` thay vì `balance`, trả về `earningBalance` sau khi cộng (FR-013)
- [X] T018 [US1] Sửa `src/routes/order/order.service.ts`: lời gọi `walletService.recordEarning` truyền `userWallet: 'EARNING'` và `balanceAfter` là số dư **ví bán hàng**
- [X] T019 [US1] Sửa `src/routes/withdrawal/withdrawal.repo.ts` → `lockPublisherProfile`: `SELECT` thêm `"earningBalance"`
- [X] T020 [US1] Sửa `src/routes/wallet/wallet.repo.ts` → `tryDebitUserBalance` và `creditUserBalance`: thêm đường trừ/cộng **ví bán hàng** (`earningBalance`), giữ nguyên đường cũ cho ví mua hàng — hai đường riêng, không thêm tham số rẽ nhánh vào hàm cũ
- [X] T021 [US1] Sửa `src/routes/withdrawal/withdrawal.service.ts` (quanh dòng 160): tạo đơn rút trừ từ `earningBalance`; ngưỡng `WITHDRAWAL_MIN_AMOUNT` đo trên `earningBalance` (FR-015, FR-016)
- [X] T022 [US1] Sửa `src/routes/withdrawal/withdrawal.service.ts` (quanh dòng 233): đường nhà phát hành **tự huỷ** hoàn về `earningBalance` (FR-018)
- [X] T023 [US1] Sửa `src/routes/withdrawal/admin-withdrawal.service.ts` (quanh dòng 144): đường quản trị viên **từ chối** hoàn về `earningBalance` (FR-017)
- [X] T024 [US1] Đổi tên trường trả về `balanceAfter` → `earningBalanceAfter` trong `src/routes/withdrawal/withdrawal.model.ts` và `src/routes/withdrawal/withdrawal.dto.ts`, áp cho **cả 4** API rút tiền (FR-021). Đây là **phá hợp đồng lộ** với phía giao diện — có chủ ý
- [X] T025 [P] [US1] **Làm bằng e2e thay vì test local**: `test/wallet-split.e2e-spec.ts` nhóm A và B — C1 (chỉ tiền nạp → từ chối ở 3 mức), C2 (rút đúng phần kiếm được, ví mua không đổi), C3 (tự huỷ hoàn về ví bán). Chạy qua HTTP với token thật, **commit được** vì CI không chạy `test:e2e`

**Checkpoint**: US1 chạy độc lập được. **Hạn chế tạm thời cho tới khi xong US2**: luồng mua hàng
vẫn chỉ trừ ví mua hàng, nên tiền trong ví bán hàng chưa tiêu được. Đó là hạn chế, không phải lỗi.

---

## Phase 4: User Story 2 — Người mua tiêu tiền từ cả hai ví (P1)

**Goal**: trừ ví mua trước, thiếu thì trừ tiếp ví bán, trong **một** câu lệnh.

**Independent Test**: ví mua 30.000đ + ví bán 100.000đ, mua sản phẩm 50.000đ → ví mua 0, ví bán
80.000đ, **hai** dòng `PURCHASE` (quickstart B2).

- [X] T026 [US2] Sửa `src/routes/order/order.repo.ts` → `lockPurchaseProfiles`: `SELECT` thêm `p."earningBalance"` và trả về trong `LockedProfile`. Số dư **trước** khi trừ là thứ duy nhất cho biết mỗi ví góp bao nhiêu (research R4)
- [X] T027 [US2] Thay `debitBalance` trong `src/routes/order/order.repo.ts` bằng `debitTwoWallets` dùng `$queryRaw` đúng câu lệnh ở research R3: `SET balance = balance - LEAST(balance, $amount), "earningBalance" = "earningBalance" - ($amount - LEAST(balance, $amount)) WHERE "userId" = $userId AND "deletedAt" IS NULL AND balance + "earningBalance" >= $amount RETURNING balance, "earningBalance"`. **Xoá `debitBalance`**, không để hai đường trừ tiền sống song song
- [X] T028 [US2] Sửa `src/routes/order/order.service.ts`: chốt chặn `InsufficientBalanceException` so với **tổng hai ví** (`profile.balance + profile.earningBalance < offer.priceAmount`), thay cho `profile.balance < offer.priceAmount` hiện tại (FR-008)
- [X] T029 [US2] Sửa `src/routes/order/order.service.ts`: tính `fromMain = balanceTrước − balanceSau` và `fromEarning = earningTrước − earningSau`, rồi **ghi mỗi chân CHỈ KHI `> 0`** (FR-010, FR-011). ⚠️ Ghi vô điều kiện hai dòng sẽ đụng `CHECK (amount > 0)` ở **ca phổ biến nhất** (ví mua đủ tiền) và thành lỗi 500 — research R4
- [X] T030 [P] [US2] **Làm bằng e2e thay vì test local**: `test/wallet-split.e2e-spec.ts` nhóm D — B1 (chỉ ví mua → đúng một dòng), B2 (tràn → hai dòng), B3 (thiếu tiền → không ví nào bị trừ), B5 (gửi lại yêu cầu → không nhân đôi), cộng ca người bán nhận tiền vào ví bán. **B6 (gói 0 đồng) chưa phủ**

**Checkpoint**: US1 + US2 cùng chạy. Mô hình hai ví đã đầy đủ về mặt tiền.

---

## Phase 5: User Story 3 — Người dùng nhìn thấy hai số dư tách bạch (P2)

**Goal**: hồ sơ trả hai con số, lịch sử ví nói rõ từng dòng thuộc ví nào và lọc được.

**Independent Test**: gọi API hồ sơ của tài khoản có cả hai loại tiền, hai trường khớp hai ví.

- [X] T031 [P] [US3] Sửa `src/routes/profile/profile.repo.ts` (dòng 34): `select` thêm `earningBalance: true`
- [X] T032 [P] [US3] Sửa `src/routes/profile/profile.model.ts` (dòng 28): thêm `earningBalance: zBigIntAsNumber()` cạnh `balance`. **Kiểu `number`, không phải `string`** — bám đúng hàng xóm của nó, dù nhánh sổ cái dùng `zBigIntAsString` (plan, gate 2)
- [X] T033 [US3] Sửa `src/routes/wallet/wallet.model.ts`: thêm `userWallet` vào `WalletTransactionOutput`; thêm `wallet: UserWalletKindSchema.optional()` vào `GetMyWalletTransactionsInput` (**không bắt buộc**, bỏ trống thì trả cả hai ví)
- [X] T034 [P] [US3] Sửa `src/routes/wallet/wallet.dto.ts` theo T033
- [X] T035 [US3] Sửa `src/routes/wallet/wallet.repo.ts`: truy vấn lịch sử nhận bộ lọc `wallet`, và **phân trang tính trên tập đã lọc** — `count` phải mang cùng mệnh đề `where` với `findMany`, không lọc sau khi phân trang (FR-029)
- [X] T036 [P] [US3] Test schema thuần `src/routes/wallet/test/wallet-split-model.spec.ts`: `wallet` bỏ trống hợp lệ, `'MAIN'`/`'EARNING'` hợp lệ, giá trị khác bị từ chối. **Test này commit được**

**Checkpoint**: người dùng thấy đúng hai ví và lọc được lịch sử.

---

## Phase 6: User Story 4 — Lên mô hình hai ví mà không ai mất tiền (P2)

**Goal**: chứng minh lần lên mô hình không dời đồng nào và không sinh bút toán nào.

**Independent Test**: ghi số dư mọi tài khoản trước khi chạy, chạy, đối chiếu từng tài khoản.

> Migration đã viết ở T008–T010. Phase này **chỉ kiểm chứng và chuẩn bị deploy** — không sửa code.

- [X] T037 [US4] Chạy quickstart A1: tạo một `WithdrawalRequest` `PENDING` rồi `migrate deploy` → migration **phải thất bại**, và `Profile` **chưa** có cột `earningBalance` (dừng ở bước 1 nghĩa là chưa gì bị đổi)
- [X] T038 [US4] Chạy quickstart A2 + A3 + A4: số dư từng người trùng khít giá trị cũ · mọi `earningBalance` = 0 · `count(*)` của `WalletTransaction` **không tăng** · 0 dòng người dùng nào có `userWallet <> 'MAIN'` · chạy lại không đổi gì
- [X] T039 [US4] Thêm mục "Deploy spec 014" vào `docs/deployment-runbook.md`: **(a)** xử hết đơn rút `PENDING`/`APPROVED` trước (FR-041, migration sẽ tự chặn) · **(b)** báo phía giao diện **hai** chỗ phá hợp đồng ở FR-042 · **(c)** sau deploy chạy lại bảng đối soát
- [ ] T040 [US4] Báo phía giao diện trước khi merge (FR-042): API hồ sơ thêm `earningBalance` (**phá ngầm** — không báo lỗi, chỉ hiện thiếu tiền) và 4 API rút tiền đổi `balanceAfter` → `earningBalanceAfter` (**phá lộ**)

**Checkpoint**: đủ điều kiện deploy.

---

## Phase 7: User Story 5 — Nhà phát hành bị khoá (P3) — **HUỶ, tiền đề sai**

> **2026-12-09**: cả phase này dựa trên một tiền đề SAI của spec. `assertActivePublisher()`
> (`publisher-access.policy.ts:25`) **đã** ném `PublisherBlockedException` từ trước, và nó chạy
> ở `withdrawal.service.ts:81` — tức là TRƯỚC chỗ tôi định chèn chốt chặn. Code T041–T043 đã
> viết xong rồi **bị gỡ bỏ** vì là code chết: nó không bao giờ chạy tới, và để lại thì thành
> nguồn sự thật thứ hai cho cùng một quy tắc.
>
> Phát hiện ra nhờ **e2e**: ca "bị khoá → 403" xanh ngay cả sau khi gỡ code. Nếu chỉ dựa vào
> `npm test` thì không bao giờ lộ.

- [~] ~~T041 Thêm exception `PublisherBlockedException`~~ — đã viết, đã gỡ
- [~] ~~T042 Đọc `PublisherAccount.status` trong `withdrawal.repo.ts`~~ — đã viết, đã gỡ
- [~] ~~T043 Chặn khi `BLOCKED` trong `withdrawal.service.ts`~~ — đã viết, đã gỡ
- [X] T044 Ca kiểm **giữ lại** và đã chạy thật: e2e nhóm C — tạo đơn khi bị khoá ra 403, ví bán hàng không đổi

**Checkpoint**: không đổi dòng code nào, nhưng từ nay có ca kiểm bảo vệ bất biến này.

---

## Phase 8: Polish & Cross-Cutting

- [X] T045 Sửa `src/routes/wallet/wallet.repo.ts` (dòng 258) và `src/routes/wallet/admin-wallet.service.ts`: `GET /admin/users/:userId/wallet` trả **hai** số dư (`balance` + `earningBalance`), kiểu `string` theo quy ước nhánh sổ cái
- [X] T046 Sửa `src/routes/wallet/wallet.repo.ts` + `wallet.model.ts`: bảng đối soát tách theo ví — `userDebtMain` và `userDebtEarning`; đẳng thức thành `tiền mặt + tự phát hành = ví mua + ví bán + ví sàn` (FR-043, FR-044)
- [X] T047 Sửa phép kiểm "số dư khớp lịch sử" trong `src/routes/wallet/wallet.repo.ts`: cộng dồn dòng `MAIN` so với `Profile.balance`, cộng dồn dòng `EARNING` so với `Profile.earningBalance`, và khi lệch thì **chỉ đích danh ví đó** (giữ hành vi spec 013)
- [X] T048 [P] Thêm `userWallet` vào từng dòng của `GET /admin/wallet-transactions`. **Không** thêm bộ lọc `wallet` cho sổ cái admin — không yêu cầu nào cần (Nguyên tắc VI)
- [X] T049 Chạy quickstart D1, D2, D3 bằng SQL trực tiếp: tiền tự phát hành **không chạm được** ví bán · 5 tổ hợp sai đều bị database từ chối · **`COMMISSION` trùng vẫn bị chặn**. T049 là phép kiểm trả nợ lớn nhất của spec này — nó chứng minh thiết kế hai index ở R1 thật sự hoạt động, chứ không chỉ sinh đúng SQL
- [X] T050 **ĐÃ ĐO TRÊN `dist` 2026-12-09** — chạy `node dist/main` thật, gọi qua HTTP với token thật: `?wallet=SYSTEM` → **422**, `?wallet=EARNING` → 200, bỏ trống → 200. Pipe validate chạy đúng trên bản dựng, không chỉ dưới vitest
- [X] T051 **Đã chạy** — e2e nhóm F: 5 lệnh mua bắn cùng lúc trên tài khoản chỉ đủ tiền cho 2. Không ví nào âm, không lỗi 5xx nào, và tiền tiêu ra đúng bằng `số đơn thành công × giá`. *(Ca "mua + tạo đơn rút cùng lúc" chưa phủ.)*
- [X] T052 `npm run lint` · `npm test` · `npm run build` đều xanh (Nguyên tắc IV). Không dùng `--no-verify`
- [X] T053 Chạy lại `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --config prisma7.config.ts` trên database cục bộ đã áp migration → phải in `No difference detected`. Đây là chốt chặn chống drift giữa `schema.prisma` viết tay và `migration.sql` viết tay

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: không phụ thuộc gì
- **Phase 2 (Foundational)**: phụ thuộc Phase 1 — **chặn toàn bộ user story**
- **Phase 3 (US1)** → **Phase 4 (US2)**: US2 phụ thuộc US1 ở chỗ `order.service.ts` và
  `order.repo.ts` bị cả hai đụng tới. Làm US2 trước sẽ phải sửa chồng
- **Phase 5 (US3)**, **Phase 7 (US5)**: độc lập với nhau và với US2, chỉ cần Phase 2
- **Phase 6 (US4)**: cần Phase 2 (migration) xong; T039/T040 nên làm sớm vì là việc của người khác
- **Phase 8 (Polish)**: cần mọi user story xong

### Một chuỗi KHÔNG đảo được

`T008 → T009 → T010`: migration viết xong, ràng buộc viết xong, rồi mới áp lên database rỗng.
T010 trượt thì quay lại T008, **không vá tạm** — `docker-build-cron-conflict` đã ghi lại rằng
build local xanh không chứng minh được gì.

### Parallel Opportunities

- Phase 2: T011, T012, T013 song song (ba file khác nhau, không phụ thuộc nhau); T016 song song với T014/T015
- Phase 5: T031, T032 song song với T033–T035; T034 và T036 song song
- Phase 7: T041 song song với T042; T044 song song sau cùng
- Phase 8: T048 song song với T045–T047
- **US3 và US5 làm song song được** nếu có hai người

### Parallel Example: Phase 2

```bash
# Ba file độc lập, chạy cùng lúc:
Task: "Sửa WALLET_ENTRY_SHAPES trong src/shared/constants/wallet.constant.ts"
Task: "Thêm UserWalletKindSchema vào src/entities/wallet-transaction.model.ts"
Task: "Thêm earningBalance vào src/entities/profile.model.ts"
```

---

## Implementation Strategy

### MVP = Phase 1 + 2 + 3 (US1)

Tới hết T025 là đã đóng được cái cửa mà spec này sinh ra để đóng: tiền nạp không rút ra tiền mặt
được nữa. Dừng ở đây **vẫn deploy được**, với một hạn chế đã biết: tiền trong ví bán hàng chưa
tiêu được để mua hàng.

### Incremental Delivery

1. Phase 1 + 2 → nền sẵn sàng, chưa hành vi nào đổi
2. + Phase 3 (US1) → **cửa rút tiền đã an toàn** → deploy được
3. + Phase 4 (US2) → ví bán hàng tiêu được → mô hình đầy đủ
4. + Phase 5 (US3) → người dùng nhìn thấy đúng hai ví
5. + Phase 6 (US4) → đủ điều kiện deploy production
6. + Phase 7 (US5) → vá lỗ tài khoản bị khoá
7. + Phase 8 → đối soát theo ví, chạy hết quickstart

---

## Notes

- `[P]` = file khác nhau, không phụ thuộc nhau
- Ba việc **không phải việc code** nhưng chặn deploy: T010 (áp migration trên DB rỗng),
  T039 (runbook), T040 (báo phía giao diện)
- **Không có route mới nào** trong spec này ⇒ **không phải seed permission**, không rủi ro 403
  sau deploy. Đây là ngoại lệ so với spec 013
- Commit theo từng task hoặc từng nhóm hợp lý. **Không commit/push nếu chủ repo chưa nói**


---

## Kết quả kiểm chứng (2026-12-09)

**Đã chạy và đạt:**

| Hạng mục | Kết quả |
|---|---|
| T010 — migration trên DB rỗng | **Đạt**. `wallet_split_probe`, toàn bộ migration từ đầu tới mới nhất chạy sạch |
| T053 — chống drift | **Đạt**. `migrate diff --from-config-datasource` in `No difference detected` |
| T052 — cổng chất lượng | **Đạt**. lint exit 0 (chỉ warning sẵn có), build exit 0, **413 test pass / 0 fail** |
| T016 + T036 — test schema | **Đạt**. 9 + 11 = 20 ca, commit được (không import service) |
| A1 — chốt chặn deploy | **Đạt**. Còn đơn `PENDING` → migration dừng P0001, và cột `earningBalance` **chưa tồn tại** → hỏng an toàn |
| A2/A3 — không dời đồng nào | **Đạt**. Số dư cũ giữ nguyên (500.000 / 9.800), ví bán = 0, tổng 509.800 không đổi, **0 bút toán mới**, 100% dòng cũ mang nhãn `MAIN` |
| A4 — chạy lại | **Đạt**. `No pending migrations`, số liệu không đổi |
| D1/D2 — ràng buộc trên **bảng thật** | **Đạt 6/6**: ADMIN_GRANT→MAIN cho qua; ADMIN_GRANT→EARNING **bị từ chối**; dòng người dùng thiếu `userWallet` bị từ chối; dòng ví sàn mang `userWallet` bị từ chối; TOPUP→EARNING bị từ chối; `earningBalance` âm bị từ chối |
| D3 — ngữ nghĩa index | **Đạt**. Hai dòng `PURCHASE` khác ví **cho qua**; `PURCHASE` trùng ví **bị từ chối**; `COMMISSION` trùng **bị từ chối** |
| **Đối chứng R1** | **Thiết kế gộp đã bị loại thật sự hỏng**: dưới một khoá `(orderId, type, userWallet)` duy nhất, hai dòng `COMMISSION` **lọt qua cả hai** → bảng có 2 dòng. Bẫy NULL là thật, không phải lý thuyết |

**Chưa chạy, nói rõ lý do:**

- **T001** — chưa tạo nhánh `feat/wallet-split`. Chờ chủ repo đồng ý; mọi thay đổi đang nằm trong
  working tree trên `staging`.
- ~~**T025, T030, T044**~~ — **ĐÃ TRẢ XONG bằng e2e thật** (`test/wallet-split.e2e-spec.ts`,
  9 ca, chạy qua HTTP với token thật trên DB `a2matex_e2e`). Đường chạy thật của
  `order.service` và `withdrawal.service` **đã chạy**.
- **T040** — báo phía giao diện: việc của người, chưa làm. Nội dung cần báo đã viết ở
  `docs/deployment-runbook.md` §B12.1.
- ~~**T050**~~ — **đã đo trên `dist`**: `?wallet=SYSTEM` → 422 khi chạy `node dist/main`.
- ~~**T051**~~ — **đã đo**: 5 lệnh mua song song, không ví nào âm, không 5xx.
- **D3 trên bảng thật**: chứng minh ngữ nghĩa index trên bảng mô phỏng có **đúng hai index y
  hệt**, không phải trên `WalletTransaction` thật — dựng một `Order` cần chuỗi khoá ngoại sâu
  (Product → Project → PublisherAccount). Ràng buộc CHECK thì đã kiểm trên bảng thật.

**Database tạm còn lại trên máy** (xoá được bất cứ lúc nào): `wallet_split_probe`,
`wallet_split_before`.


---

## E2E (2026-12-09) — `test/wallet-split.e2e-spec.ts`

Chạy bằng tay, **không** trên CI (CI chỉ chạy `lint` + `test`):

```bash
DATABASE_URL="postgresql://.../a2matex_e2e?schema=public" npm run test:e2e
```

**12/12 xanh, chạy lại nhiều lần ra cùng kết quả.**

| Nhóm | Ca | Chứng minh |
|---|---|---|
| A | Chỉ có tiền nạp → từ chối ở **cả ba** mức tiền, 0 đơn được tạo | SC-001 — lý do spec này tồn tại |
| B | Rút 300k từ ví bán → ví mua **vẫn nguyên 500k**; body có `earningBalanceAfter`, **không còn** `balanceAfter` | FR-015, FR-021 |
| B | Tự huỷ → tiền về **ví bán hàng**, bút toán `WITHDRAWAL_REVERSAL` mang ví `EARNING` | FR-018 |
| C | Bị khoá → 403, ví bán không đổi | bất biến có sẵn |
| D | Ví mua đủ tiền → **đúng 1** dòng sổ cái, không dòng 0đ | FR-011 |
| D | Tràn ví → **2** dòng (`MAIN` 30k + `EARNING` 20k), `balanceAfter` của từng ví đúng | FR-007, FR-010 |
| D | Tổng hai ví không đủ → 409, **không ví nào bị trừ**, 0 bút toán | FR-008, FR-009 |
| D | Gửi lại cùng `idempotency-key` → cùng đơn, không trừ lần hai, vẫn 2 dòng | FR-012 |
| D | Người bán nhận 35.000đ vào **ví bán hàng**, ví mua không đổi | FR-013 |
| E | `?wallet=EARNING` chỉ trả dòng ví bán, `totalItems` tính trên tập đã lọc | FR-029 |
| E | `?wallet=SYSTEM` → **422**, không phải 500 | Nguyên tắc I |
| F | 5 lệnh mua song song, chỉ đủ tiền cho 2 → không ví nào âm, không 5xx, tiền tiêu ra khớp số đơn thành công | SC-007, FR-006 |

**Ba thứ e2e bắt được mà mọi lớp kiểm khác đã bỏ sót:**

1. **Code T041–T043 là code chết** — `assertActivePublisher()` đã chặn tài khoản bị khoá từ
   trước. Tiền đề của quyết định 7 trong spec là sai.
2. **Response bị interceptor bọc trong `{ data, statusCode }`.** Bản e2e đầu đọc `res.body.id`
   ra `undefined`, Prisma **bỏ qua** bộ lọc `orderId`, và phép đếm dòng sổ cái **xanh một cách
   tình cờ**. Nếu không soi body thì ba ca nhóm D đã xanh sai.
3. **Hai mã lỗi tôi đoán sai**: thiếu tiền là **409** (ConflictException) chứ không 422, và
   `POST /withdrawals` trả **200** chứ không 201.


---

## Code review (2026-12-10) — 4 phát hiện, đã sửa hết

Chạy `/code-review high` trên backend. Hai phát hiện đầu là lỗi thật mà cả 413 unit test,
12 e2e và 6 phép kiểm ràng buộc DB đều không bắt được.

### 1. HIGH — migration KHÔNG chạy được trên bất kỳ DB nào có lịch sử

Bước backfill gắn nhãn `MAIN` cho **mọi** dòng cũ (đúng — migration không dời đồng nào), nhưng
`accountKind_check` lại đòi `EARNING` phải ở ví `EARNING`. `ADD CONSTRAINT` quét toàn bảng, nên
mọi dòng `EARNING`/`WITHDRAWAL`/`WITHDRAWAL_REVERSAL` cũ đều vi phạm → **23514**, deploy hỏng.

**Tái hiện**: DB có đúng **một** dòng `WITHDRAWAL` cũ là `migrate deploy` ném
`check constraint "WalletTransaction_accountKind_check" is violated by some row`.

**Vì sao mọi lớp kiểm của tôi đều trượt**: `wallet_split_probe` là DB rỗng; `wallet_split_before`
tôi chỉ seed dòng `ADMIN_GRANT` — loại duy nhất hợp lệ ở ví MAIN; `a2matex_e2e` dựng từ rỗng.
Không môi trường nào có dòng `EARNING` hay `WITHDRAWAL` cũ.

**Sửa**: thêm `NOT VALID` cho `accountKind_check`. Dòng cũ được bảo lưu, dòng mới vẫn bị ép đủ.
Đã kiểm cả hai chiều: migration chạy sạch trên DB có lịch sử, và dòng mới `WITHDRAWAL`→MAIN,
`ADMIN_GRANT`→EARNING vẫn bị database từ chối.
**Sổ cái là ghi-một-lần nên dòng cũ không bao giờ bị kiểm lại. ĐỪNG chạy `VALIDATE CONSTRAINT`.**

### 2. MEDIUM — màn hình ví một người không còn tự cân

`findBalanceBreakdown` gộp bút toán của **cả hai ví**, trong khi output giờ trả hai số dư riêng.
`totalIn − totalOut` không khớp con số nào bên cạnh nó, và hai comment khẳng định bất biến cũ
trở thành sai. Đây là màn hình quản trị viên dùng để quyết định chi tiền.

**Sửa**: thêm `totalBalance` (tổng hai ví) vào output, sửa cả hai comment.

### 3. LOW — câu SQL kiểm tra sau deploy trong runbook mâu thuẫn với ràng buộc
Tự hết sau khi sửa (1): với `NOT VALID`, dòng cũ mang nhãn MAIN là hợp lệ, đúng như câu SQL chờ.
Đã thêm mục **B12.1b** giải thích `NOT VALID` và cảnh báo không chạy `VALIDATE CONSTRAINT`.

### 4. LOW — chốt chặn `insertEntry` hở chiều ngược
`userWallet` có mà `userId` không có thì bị xếp nhầm thành `'SYSTEM'`, lọt qua, rồi chết ở
database thành 500 không tên. **Sửa**: kiểm cả hai chiều trước khi phân loại.

**Sau khi sửa**: lint exit 0 · build exit 0 · 413 unit test · 12 e2e · drift `No difference
detected` trên DB có lịch sử.

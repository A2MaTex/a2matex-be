---

description: "Danh sách công việc — Chia sẻ bản dùng thử riêng tư (private beta)"
---

# Tasks: Chia sẻ bản dùng thử riêng tư (private beta)

**Input**: Tài liệu thiết kế trong `/specs/017-private-beta-share/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/private-beta-api.md),
[quickstart.md](./quickstart.md)

**Tests**: Chỉ sinh task kiểm thử ở những chỗ tài liệu thiết kế **đòi đích danh** — không làm
TDD toàn bộ. Ba nhóm bắt buộc: bất biến `ALREADY_DONE` ([R18](./research.md)), bốn tổ hợp cách
ly kênh ([R10](./research.md), [R11](./research.md)), và không hồi quy luồng công khai (FR-057).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: chạy song song được (khác file, không phụ thuộc task chưa xong)
- **[Story]**: thuộc user story nào (US1…US5)
- Mọi task đều ghi đường dẫn file cụ thể

## Path Conventions

Web service đơn khối: `src/` ở gốc repo. Migration ở `prisma/migrations/`.

---

## ⚠️ Đọc trước khi bắt đầu

**Phase 2 là nơi duy nhất có thể làm sai tiền.** `entitlement.repo.ts:372` nằm trên đường mua
hàng và gãy **lúc chạy**, không lúc biên dịch — đã đo: `ERROR 42P10`
([R3](./research.md)). Bảy vị trí SQL thô mỗi vị trí **một task riêng**, không gộp.

**Không sang Phase 3 khi T028 chưa xanh.**

Mọi hành vi PostgreSQL mà kế hoạch dựa vào đã đo thật trên 17.12 ngày 2026-12-16 — không cần đo
lại, nhưng **phải đọc** [research.md](./research.md) mục Tổng kết phép đo trước khi viết
migration.

---

## Phase 1: Setup

- [x] T001 Tạo nhánh `feat/private-beta-share` tách từ `staging` — **cần chủ repo đồng ý trước**, và xử lý `specs/016-publisher-revenue-report/` cùng hai file `docs/a2matex-*-implementation*.md` đang untracked để chúng không bị mang theo
- [x] T002 Dựng môi trường cục bộ theo [quickstart.md](./quickstart.md) Bước 1, **kiểm `.env` trước**: `grep -E '^(POSTGRES_HOST|DATABASE_URL)=' .env` — `POSTGRES_HOST` đang trỏ `db.a2matex.com` là cơ sở dữ liệu **dùng chung**, xác minh lệnh migrate thực sự dùng biến nào trước khi chạy
- [x] T003 Chạy `npm run prisma:generate` và `npm run build` trên code chưa sửa để có mốc so sánh xanh

---

## Phase 2: Foundational — Schema + kiểm toán quyền truy cập 🔴 BLOCKING

**Chặn toàn bộ Phase 3–7.** Đây là phần rủi ro cao nhất của cả tính năng.

### 2.1 — Hằng số và enum dùng chung

- [x] T004 [P] Thêm `ReleaseChannel = { PUBLIC, PRIVATE }` và giá trị `PRIVATE_SHARE` vào `EntitlementGrantSource` trong `src/shared/constants/entitlement.constant.ts`
- [x] T005 [P] Thêm `InvitationStatus = { PENDING, ACCEPTED, CANCELLED }` vào `src/shared/constants/` (file hằng số mới của module hoặc file dùng chung theo quy ước sẵn có) — **không** có `EXPIRED` (quyết định #14 bỏ hạn riêng cho lời mời) và **không** có `DECLINED` (ngoài phạm vi)

### 2.2 — Schema Prisma

- [x] T006 Thêm `enum ReleaseChannel` và `enum InvitationStatus` vào `prisma/schema.prisma`; thêm `PRIVATE_SHARE` vào `enum EntitlementGrantSource`
- [x] T007 Thêm `type ReleaseChannel @default(PUBLIC)` vào model `Submission` trong `prisma/schema.prisma` — **không** thêm chỉ mục mới, `@@unique([productId, number])` đã phục vụ đường truy cập ([data-model.md](./data-model.md) mục 2)
- [x] T008 Thêm `type ReleaseChannel @default(PUBLIC)` vào model `WorkflowRevision` và **bỏ** `@@unique([projectId, sourceDraftVersion], map: "WorkflowRevision_project_draftVersion_key")` trong `prisma/schema.prisma` — khoá này chuyển thành chỉ mục bộ phận viết tay ở T014
- [x] T009 Thêm `type ReleaseChannel @default(PUBLIC)` vào model `ProductRelease` trong `prisma/schema.prisma` — **giữ nguyên** `@@unique([productId, version])`, R1 đã xử lý xung đột không gian tên bằng hậu tố
- [x] T010 Thêm `betaReleaseId String? @db.Uuid` và quan hệ `betaRelease ProductRelease? @relation("BetaProductRelease", ...)` vào model `Product`, kèm quan hệ ngược trên `ProductRelease`, trong `prisma/schema.prisma`
- [x] T011 Thêm `channel ReleaseChannel @default(PUBLIC)` vào model `Entitlement` và đổi `@@unique([customerId, productId])` thành `@@unique([customerId, productId, channel])` trong `prisma/schema.prisma` — cột **NOT NULL**, giá trị rỗng làm khoá mất tác dụng, đã đo ([R4](./research.md))
- [x] T012 Thêm model `Invitation` vào `prisma/schema.prisma` theo đúng khối ở [data-model.md](./data-model.md) mục 6: `senderId`/`receiverId`/`productId` đều `@db.Uuid` NOT NULL, `status InvitationStatus @default(PENDING)`, `startsAt`/`expiresAt` `DateTime @db.Timestamptz(6)` **NOT NULL**, `acceptedAt`/`cancelledAt` nullable, hai quan hệ `User` đặt tên `InvitationSender`/`InvitationReceiver` với `onDelete: NoAction`, hai chỉ mục `@@index([receiverId, status])` và `@@index([productId, status])`

### 2.3 — Migration (HAI file, không phải một)

- [x] T013 Tạo **migration A** chỉ chứa `ALTER TYPE "EntitlementGrantSource" ADD VALUE 'PRIVATE_SHARE';` trong `prisma/migrations/<ts>_private_beta_enum_value/migration.sql` — tách riêng vì giá trị thêm vào enum **đang có** không dùng được trong cùng transaction, đã đo: `ERROR: unsafe use of new value` ([R20](./research.md))
- [x] T014 Tạo **migration B** trong `prisma/migrations/<ts>_private_beta/migration.sql` bằng `npm run prisma:migrate:create`, rồi sửa tay để bảo đảm thứ tự `Entitlement`: (1) `ADD COLUMN channel ... NOT NULL DEFAULT 'PUBLIC'` → (2) `DROP` khoá cũ `("customerId","productId")` → (3) `CREATE` khoá mới `("customerId","productId",channel)`. Bước 1 **phải** đứng trước bước 2 — đảo thứ tự tạo cửa sổ mất ràng buộc ngay giữa lúc deploy
- [x] T015 Thêm vào `prisma/migrations/<ts>_private_beta/migration.sql` hai chỉ mục bộ phận viết tay (Prisma không diễn đạt được mệnh đề `WHERE`): `DROP INDEX "WorkflowRevision_project_draftVersion_key"` rồi `CREATE UNIQUE INDEX "WorkflowRevision_public_draft_key" ON "WorkflowRevision" ("projectId","sourceDraftVersion") WHERE "type" = 'PUBLIC'`, và `CREATE UNIQUE INDEX "Invitation_pending_receiver_product_key" ON "Invitation" ("receiverId","productId") WHERE status = 'PENDING'`
- [x] T016 Thêm vào `prisma/migrations/<ts>_private_beta/migration.sql` ràng buộc `ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_period_check" CHECK ("expiresAt" > "startsAt")`
- [x] T017 Chạy migration trên **cơ sở dữ liệu nháp rỗng** và xác minh bằng `npx prisma migrate diff --config prisma7.config.ts --from-config-datasource --to-schema prisma/schema.prisma --exit-code` — `migrate deploy` có thể báo "up to date" khi cơ sở dữ liệu thiếu cột, chỉ `migrate diff` phát hiện được ([quickstart.md](./quickstart.md) Bước 3)
- [x] T018 Xác minh hai khoá duy nhất đã đổi đúng bằng truy vấn `pg_indexes` ở [quickstart.md](./quickstart.md) Bước 3a — chỉ mục `WorkflowRevision` phải có mệnh đề `WHERE (type = 'PUBLIC'...)`, chỉ mục `Entitlement` phải đủ ba cột
- [x] T019 Chạy `npm run prisma:generate` rồi `npm run build` — **kỳ vọng lỗi biên dịch** ở `src/routes/entitlement/entitlement.repo.ts:278` (`customerId_productId` đổi tên). Đây là tin tốt: TypeScript đang bắt nhóm A của [R3](./research.md)

### 2.4 — Kiểm toán các vị trí SQL thô gãy LẶNG LẼ (thực tế: 4, không phải 7)

Mỗi vị trí **một task riêng**, mỗi task **một ca kiểm chạy thật**. Không gộp. Chúng không gãy
lúc biên dịch, không gãy lúc dựng ảnh, không gãy lúc khởi động.

> **Đính chính (2026-12-16, lúc thực hiện)**: con số "7 vị trí" trong plan là **sai**. Nó đếm
> theo *câu lệnh SQL thô chạm bảng*, không theo *câu lệnh lọc bằng khoá cũ*. Đọc từng thân hàm
> cho ra **4 vị trí thật**: `findByCustomerProductForUpdate`, `findUsage`, `upsertFromOrder`
> (`ON CONFLICT`), và `launcher.repo.listForCustomer`. Ba vị trí còn lại lọc bằng `WHERE id` —
> khoá chính — nên không bị ảnh hưởng. Một vị trí thứ năm (`findForOrderSummary`) dùng khoá ghép
> Prisma nên **TypeScript bắt được**, thuộc nhóm A.

- [x] T020 🔴 Sửa `ON CONFLICT ("customerId","productId") DO UPDATE` → thêm `channel` tại `src/routes/entitlement/entitlement.repo.ts:372` (`insertFromOrder`). **Đây là đường mua hàng.** Đã đo: mệnh đề hai cột trên khoá ba cột ném `ERROR 42P10` lúc chạy ([R3](./research.md))
- [x] T021 [P] Thêm điều kiện `channel` vào truy vấn thô tại `src/routes/entitlement/entitlement.repo.ts:157`
- [x] T022 [P] ~~Thêm `channel` tại `src/routes/entitlement/entitlement.repo.ts:170`~~ — **KHÔNG CẦN**: `lockByIdForUpdate` lọc bằng `WHERE id`, khoá chính. Không ảnh hưởng
- [x] T023 [P] ~~Thêm `channel` vào `UPDATE` tại `src/routes/entitlement/entitlement.repo.ts:224`~~ — **KHÔNG CẦN**: `overwriteFromAdminGrant` lọc bằng `WHERE id`
- [x] T024 [P] ~~Thêm `channel` vào `UPDATE` tại `src/routes/entitlement/entitlement.repo.ts:250`~~ — **KHÔNG CẦN**: `revoke` lọc bằng `WHERE id`
- [x] T025 [P] Thêm điều kiện `channel` vào `findUsage` tại `src/routes/entitlement/entitlement.repo.ts:337`
- [x] T026 [P] Thêm `AND e.channel = 'PUBLIC'` vào `listForCustomer` tại `src/routes/launcher/launcher.repo.ts:64` — truy vấn thư viện công khai **giữ nguyên mọi điều kiện còn lại**, kể cả `grantSource = 'ORDER'` và loại trừ `DRAFT`
- [x] T027 Cho `checkUsage` và `lockForAuthorization` trong `src/routes/entitlement/entitlement.service.ts` nhận tham số `channel`, và sửa `findByCustomerProductForUpdate` ở repo tương ứng — mọi caller phải truyền kênh tường minh, **không** đặt mặc định ngầm
- [x] T028 🔴 **CỔNG CHẶN — ĐÃ QUA**: chạy `npm run build`, `npm run test -- entitlement order`, và một lượt **mua hàng thật** trên môi trường cục bộ (tạo user → nạp ví → mua sản phẩm). Kỳ vọng: mua thành công, quyền tạo ra có `channel = PUBLIC` và `grantSource = ORDER`. Nếu trả 500, đọc log PostgreSQL tìm mã `42P10` — log ứng dụng chỉ in `error.name` ([quickstart.md](./quickstart.md) Bước 4)

**Checkpoint**: T028 xanh thì mới sang Phase 3.

---

## Phase 3: User Story 1 — Publisher dựng được bản dùng thử riêng tư (P1) 🎯 MVP

**Mục tiêu**: Publisher bấm Build trong Studio, hệ thống quét, tự chấp nhận, đóng gói và trỏ
con trỏ bản dùng thử — không qua admin duyệt, không lộ ra chợ.

**Kiểm độc lập**: Dựng bản dùng thử cho một dự án chưa có sản phẩm; kiểm sản phẩm được tạo ở
trạng thái `DRAFT`, bản phát hành mang `type = PRIVATE`, `Product.betaReleaseId` trỏ đúng, và
`Product.currentReleaseId` **vẫn NULL**.

### 3.1 — Đông cứng workflow theo kênh

- [x] T029 [P] [US1] Cho `createFromDraft` nhận tham số kênh và truyền xuống `create` trong `src/routes/workflow-revision/workflow-revision.service.ts` và `src/routes/workflow-revision/workflow-revision.repo.ts` — kênh **truyền xuống**, không nhận từ tham số rời, để bất biến `WorkflowRevision.type == Submission.type` giữ ở một chỗ

### 3.2 — Nới ràng buộc cho kênh riêng tư

- [x] T030 [P] [US1] Tách nhánh `ProductSubmissionSnapshot` theo kênh trong `src/entities/submission.model.ts`: nhánh `PUBLIC` giữ `slug: z.string().min(1)` **nguyên từng ký tự**, nhánh `PRIVATE` cho `slug` nullable ([R2](./research.md))
- [x] T031 [US1] Tách nhánh `buildProductSnapshot` theo kênh trong `src/routes/submission/submission.util.ts`: `PRIVATE` chỉ bắt buộc `name` (trống thì lấy `Project.name`), bỏ check `slug`/`shortDescription`/`description`, không bắt buộc icon. Nhánh `PUBLIC` **vẫn ném** `SubmissionProductIncompleteException` như hiện nay (FR-005)
- [x] T032 [US1] Sửa `findOpenSubmission` trong `src/routes/submission/submission.repo.ts` nhận thêm `type`, và với `PRIVATE` chỉ tính là đang mở khi `status = PENDING_SCAN` **và** `scanStatus IN (QUEUED, RUNNING)`. Nhánh `PUBLIC` giữ `OPEN_SUBMISSION_STATUSES` **nguyên từng ký tự** (FR-008c, FR-008d)
- [x] T033 [US1] Thêm mã lỗi riêng cho xung đột lượt dựng riêng tư trong `src/routes/submission/submission.error.ts` — dùng chung `SubmissionAlreadyOpenException` sẽ đẩy publisher đi tìm ở trang quản lý submission và không thấy gì ([R6](./research.md))

### 3.3 — Module private-beta và quy tắc phiên bản

- [x] T034 [P] [US1] Tạo module `src/routes/private-beta/` theo quy ước `nest g module/controller/service routes/private-beta --no-spec`, kèm `private-beta.model.ts`, `private-beta.dto.ts`, `private-beta.error.ts`, `private-beta.repo.ts`
- [x] T035 [US1] Khai báo pattern phiên bản **chỉ dùng cho luồng riêng tư** trong `src/routes/private-beta/private-beta.model.ts`: `/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/`. Pattern **từ chối** số hiệu không hậu tố. **KHÔNG đụng** `STRICT_SEMANTIC_VERSION_PATTERN` tại `src/routes/node-catalog/node-catalog.constant.ts:105` — nó dùng chung cho node-catalog, studio-release, workflow-compiler ([R1](./research.md))
- [x] T036 [US1] Khai báo schema thân yêu cầu riêng tư trong `src/routes/private-beta/private-beta.model.ts`: chỉ nhận `changelog` (không bắt buộc, mặc định `"Beta build"`). Gửi kèm `version`, `minimumLauncherVersion`, `minimumRuntimeVersion` hay `reviewContext` là **lỗi xác thực**, không bỏ qua lặng lẽ (FR-006)

### 3.4 — Đường tạo lượt dựng riêng tư

- [x] T037 [US1] Thêm nhánh `PRIVATE` vào `commitCreate` trong `src/routes/submission/submission.service.ts`: tự tìm-hoặc-tạo sản phẩm từ `projectId` ở trạng thái `DRAFT` (FR-002), truyền kênh xuống `createFromDraft`, gọi `findOpenSubmission` với `type`
- [x] T038 🔴 [US1] Sinh số hiệu phiên bản `0.0.1-beta.<Submission.number>` trong `src/routes/submission/submission.service.ts`. **PHẢI** lấy từ `Submission.number` — đại lượng được cấp ở dòng 325 **bên trong** giao dịch đã khoá sản phẩm ở dòng 290. **KHÔNG** đếm số bản phát hành: chúng được tạo ở tiến trình nền ngoài mọi khoá, nên hai lượt dựng cùng sống sẽ tính ra cùng số hiệu và lượt sau gãy **sau khi đã quét và đóng gói xong** (FR-007a, [R19](./research.md))
- [x] T039 [US1] Điền `minimumLauncherVersion` và `minimumRuntimeVersion` từ `SystemSetting`, và `reviewContext` rỗng, cho lượt dựng riêng tư trong `src/routes/submission/submission.service.ts` (FR-006)

### 3.5 — Tự chấp nhận sau khi quét

- [x] T040 🔴 [US1] Viết `src/routes/private-beta/post-scan.service.ts`: đọc lại trạng thái quét đã lưu, với `PRIVATE` + `PASSED` thì chuyển `APPROVED` rồi phát thông điệp `product-release.build.requested` sau khi commit; với `FAILED_VALIDATION`/`FAILED_COMPILATION` thì chuyển `REJECTED` và dừng, **không thử lại**. Đặt ở module này **chứ không** trong `src/routes/submission/scan/` — module quét cố ý không phụ thuộc queue ([R5](./research.md))
- [x] T041 🔴 [US1] Gọi `post-scan.service` từ `src/consumer/handlers/submission-scan.handler.ts` **kể cả khi `run()` trả `ALREADY_DONE`**, không chỉ khi `COMPLETED`. Kèm bình luận tại chỗ nói rõ: bỏ nhánh này thì lượt dựng riêng tư nằm vĩnh viễn ở `APPROVED` **lặng lẽ**, vì khác luồng công khai, không có admin nào chờ duyệt để lộ ra ([R18](./research.md))
- [x] T042 🔴 [US1] **Test bắt buộc** cho T041 trong `src/routes/private-beta/test/post-scan.spec.ts`: mô phỏng giao lại thông điệp quét sau khi trạng thái quét đã chung cuộc; khẳng định `scanAttempt` **không tăng**, lượt dựng chuyển `APPROVED`, và thông điệp dựng **được phát lại**. Nhớ `vi.mock('.../system.constant.ts')` ở đầu file ([R12](./research.md))
- [x] T043 [US1] Đăng ký module mới trong `src/consumer/consumer.module.ts` sao cho handler tiêm được `post-scan.service` mà **không** kéo controller HTTP vào tiến trình consumer

### 3.6 — Đóng gói và phát hành bản riêng tư

- [x] T044 [US1] Chép `type` từ lượt dựng sang bản phát hành khi tạo, trong `src/routes/product-release/services/product-release-build.service.ts` — chép từ lượt dựng, **không** nhận `type` qua tham số (một tham số là một chỗ để truyền sai)
- [x] T045 [US1] Đặt tên tệp gói bản dùng thử thành `<productId>-<version>.a2m` tại `src/routes/product-release/services/product-release-build.service.ts:115` — slug rỗng sẽ cho tên `null-0.0.1-beta.1.a2m` ([R2](./research.md)). Nhánh `PUBLIC` giữ `<slug>-<version>.a2m`
- [x] T046 🔴 [US1] Trong giao dịch phát hành tại `src/routes/product-release/services/product-release-build.service.ts`, với bản `PRIVATE` thì đặt `Product.betaReleaseId` **kèm chốt chặn chống lùi**: nếu con trỏ đang NULL thì đặt; ngược lại đọc `Submission.number` của bản đang được trỏ và chỉ đặt khi số của ứng viên **lớn hơn**. Trường hợp nhỏ hơn thì vẫn `PUBLISHED` nhưng **không** đổi con trỏ (FR-018a, FR-018b). Nối `getCurrentReleaseNumber` ở `src/shared/repositories/product-release.repo.ts:178` — hàm đã có sẵn nhưng là **code chết chưa ai gọi** ([R17](./research.md))
- [x] T047 [US1] Khẳng định trong `src/routes/product-release/services/product-release-build.service.ts` rằng giao dịch phát hành bản riêng tư **không được** chạm `Product.currentReleaseId`, và nhánh công khai **không được** chạm `betaReleaseId` — hai con trỏ độc lập hoàn toàn (FR-057)
- [x] T048 [US1] Thu dọn bản dùng thử cũ trong `src/routes/product-release/services/product-release-build.service.ts` theo đúng bốn bước ở [R8](./research.md): ghi `objectKey` + `staticId` xuống trước → xoá đối tượng kho lưu trữ → đặt `packageStaticId = NULL, disabledAt = now()` → xoá bản ghi tệp. **Giữ row `ProductRelease`** — khoá ngoại `ExecutionLease.productReleaseId` là `onDelete: NoAction` nên xoá row sẽ nổ. Thu dọn hỏng **không** làm lượt dựng thất bại (FR-016)

### 3.7 — API và phân quyền

- [ ] T049 [US1] Mở rộng thân yêu cầu `POST /submissions` nhận `type: "PRIVATE"` trong `src/routes/submission/submission.dto.ts` và controller tương ứng — thân hiện tại **không đổi một ký tự** khi `type` vắng mặt hoặc `PUBLIC`
- [x] T050 [US1] Viết route `GET /projects/:projectId/beta` trong `src/routes/private-beta/private-beta.controller.ts` trả `currentBeta`, `activeBuild`, `lastFailure` theo đúng hình dạng ở [contracts](./contracts/private-beta-api.md) mục 3 — `findings` trả **nguyên văn** từ `scanResult` đã lưu, cắt ở số lượng trần, không diễn giải lại
- [x] T051 [US1] Seed permission cho route `GET /projects/:projectId/beta` trong `src/seed/create-permissions.ts` với scope `OWN` — Nguyên tắc II bắt seed nằm **trong cùng** thay đổi (FR-058)

### 3.8 — Nghiệm thu US1

- [x] T052 [US1] Chạy [quickstart.md](./quickstart.md) Bước 5a–5c và **5c-bis**: dựng bản dùng thử từ draft v12 rồi submit chính v12 đó lên chợ — phải **thành công** (FR-008a); submit v12 lần hai lên chợ phải **bị chặn** (FR-008b)
- [x] T053 [US1] Chạy [quickstart.md](./quickstart.md) Bước 7 và 7b: dựng bản thứ hai, kiểm số hiệu khớp `Submission.number` của chính dòng đó; rồi chạy hai lượt dựng song song và khẳng định con trỏ **không lùi**

**Checkpoint**: Hết Phase 3 là đã có MVP — publisher dựng được bản dùng thử. Chưa chia sẻ được.

---

## Phase 4: User Story 2 — Mời và chấp nhận (P1)

**Mục tiêu**: Publisher mời bằng email kèm khoảng thời gian; người nhận chấp nhận và có quyền.

**Kiểm độc lập**: Gửi lời mời tới tài khoản khác, chấp nhận bằng tài khoản đó, kiểm quyền kênh
riêng tư được tạo đúng hai mốc và quyền kênh công khai của người đó (nếu có) **không bị động**.

- [ ] T054 [P] [US2] Viết `src/routes/private-beta/private-beta.repo.ts` phần lời mời: tạo, tìm lời mời đang chờ theo `(receiverId, productId)`, khoá dòng để chấp nhận, liệt kê theo người nhận và theo sản phẩm
- [ ] T055 [US2] Viết `POST /products/:productId/invitations` trong `src/routes/private-beta/private-beta.service.ts`: nhận `email` + `startsAt` + `expiresAt` **tuyệt đối**; từ chối email chưa đăng ký (FR-027), người nhận không có Customer account đang hoạt động (FR-028), tự mời chính mình (FR-029), sản phẩm chưa có bản dùng thử (FR-030), `expiresAt ≤ startsAt` hoặc trong quá khứ (FR-031) — **bốn mã lỗi 422 khác nhau**, không gộp
- [ ] T056 [US2] Phản hồi tạo lời mời **không chứa email** người nhận (`src/routes/private-beta/private-beta.model.ts`) — trả lại biến route thành máy dò tài khoản
- [ ] T057 [US2] Thêm giới hạn tần suất cho route tạo lời mời trong `src/routes/private-beta/private-beta.controller.ts` — route này cho biết một email có tồn tại trong hệ thống hay không
- [ ] T058 [US2] Xử lý mời trùng trong `src/routes/private-beta/private-beta.service.ts`: cùng người cùng sản phẩm trả về lời mời đang treo (`200`) và gửi lại thư, **không** tạo bản ghi thứ hai; bắt lỗi khoá duy nhất bộ phận `Invitation_pending_receiver_product_key` và tải lại dòng thắng (FR-033)
- [ ] T059 [P] [US2] Viết `GET /invitations/me` có phân trang trong `src/routes/private-beta/private-beta.controller.ts`, chỉ trả `status = PENDING` kèm tên người gửi, tên sản phẩm và hai mốc (FR-035)
- [ ] T060 🔴 [US2] Viết `POST /invitations/:id/accept` trong `src/routes/private-beta/private-beta.service.ts`: khoá dòng lời mời **trước** khi đọc trạng thái; tạo quyền kênh riêng tư và chuyển `ACCEPTED` trong **cùng một giao dịch** (FR-036). Chấp nhận đồng thời chỉ tạo **một** quyền (FR-037); chấp nhận lại trả đúng kết quả cũ cho người nhận hợp lệ (FR-038); kiểm lại tư cách người nhận tại bước này (FR-039)
- [ ] T061 🔴 [US2] Bản ghi quyền tạo ra phải có `channel = PRIVATE`, `grantSource = PRIVATE_SHARE`, **`grantedById = NULL`**, và `grantSnapshot = { schemaVersion, invitationId, senderId, productId, acceptedAt }`. `grantedById` phải rỗng vì `Entitlement_granted_by_check` là **tương đương hai chiều** — đã đo, ghi người gửi vào đó làm lệnh ghi hỏng lúc chạy ([R15](./research.md))
- [ ] T062 [US2] Đường chấp nhận **không dùng lại** `EntitlementService.grant()` — phương thức đó ném `EntitlementProductNotActiveException` khi sản phẩm không `ACTIVE`, mà sản phẩm chỉ có bản dùng thử thì ở `DRAFT`. Tự ghi bản ghi quyền trong `src/routes/private-beta/private-beta.repo.ts` ([R13](./research.md))
- [ ] T063 [US2] Khẳng định đường chấp nhận trong `src/routes/private-beta/private-beta.service.ts` **không** gọi sang `src/routes/order/`, `src/routes/wallet/` hay bất kỳ dịch vụ thương mại nào — không đơn hàng, không bút toán ví, không hoa hồng (FR-040)
- [ ] T064 [P] [US2] Viết mẫu thư mời trong `src/shared/notification-templates/private-beta-invitation.email.tsx`: tên người gửi, tên sản phẩm, khoảng thời gian truy cập, và nói rõ workflow đã được **kiểm tự động**, **chưa** qua admin duyệt công khai. **Không** chứa khoá nội dung, liên kết tải, hay thông tin tài khoản nào khác (FR-055)
- [ ] T065 [US2] Thêm phương thức gửi thư mời vào `src/shared/services/email.service.tsx` với `idempotencyKey = "private-beta-invite:<invitationId>"`, và gọi nó từ `src/routes/private-beta/private-beta.service.ts` cả khi tạo lời mời mới lẫn khi trả lại lời mời đang treo ở T058 (FR-034)
- [ ] T066 [US2] Seed permission cho ba route `POST /products/:productId/invitations`, `GET /invitations/me`, `POST /invitations/:id/accept` trong `src/seed/create-permissions.ts`, scope `OWN`
- [ ] T067 [US2] Chạy [quickstart.md](./quickstart.md) Bước 5d và **6a**: kiểm một người vừa mua vừa được mời có **đúng hai dòng** quyền, cả hai còn nguyên hạn, không dòng nào bị ghi đè (SC-007)

---

## Phase 5: User Story 3 — Tải và chạy bản dùng thử (P2)

**Mục tiêu**: Người được mời thấy bản dùng thử ở Launcher, tải được, chạy được. Publisher thấy
bản của chính mình mà không cần lời mời.

**Kiểm độc lập**: Với tài khoản giữ quyền riêng tư, gọi thư viện bản dùng thử và kiểm chỉ thấy
đúng sản phẩm được mời; tải gói và xin phiên chạy thành công; rồi kiểm cùng tài khoản đó
**không** tải được gói của bản công khai cùng sản phẩm.

- [ ] T068 🔴 [US3] Viết truy vấn thư viện bản dùng thử **RIÊNG** trong `src/routes/launcher/launcher.repo.ts` — **không sửa một ký tự** nào của `listForCustomer`. Hai nhánh hợp nhất: `INVITATION` (quyền `channel = PRIVATE`, `ACTIVE`, chưa thu hồi, `startsAt <= now < expiresAt`) và `OWNER` (caller sở hữu `PublisherAccount` của sản phẩm, **không cần** bản ghi quyền). Cả hai `JOIN ProductRelease ON pr.id = p."betaReleaseId"` nên chỉ bản hiện hành xuất hiện. **Không** lọc `p.status NOT IN ('DRAFT')` (FR-049)
- [ ] T069 [US3] Áp cổng `hasActiveCustomer` **theo nhánh**, không ở đầu route, trong `src/routes/launcher/launcher.service.ts`: nhánh `INVITATION` giữ cổng, nhánh `OWNER` **bỏ qua**. Áp nguyên cổng đó sẽ khoá publisher ra khỏi thư viện beta của chính họ (FR-049b). Caller không thoả nhánh nào nhận danh sách **rỗng**, không phải `403`
- [ ] T070 [US3] Viết route `GET /launcher/beta-products` trong `src/routes/launcher/launcher.controller.ts` trả `accessSource: "INVITATION" | "OWNER"` cùng `currentBeta` theo hình dạng ở [contracts](./contracts/private-beta-api.md) mục 6. Người vừa sở hữu vừa được mời chỉ thấy **một** mục, nhánh chủ sở hữu thắng
- [ ] T071 🔴 [US3] Thêm nhánh gói riêng tư **ĐỨNG TRƯỚC** nhánh hiện tại trong `assertPackageFileAccess` tại `src/routes/static/static.controller.ts`: cho qua admin, cho qua chủ sở hữu sản phẩm, cho qua người giữ quyền `PRIVATE` còn hiệu lực **và** `release.id = product.betaReleaseId`; ngược lại `403`. Nhánh cũ cho qua **mọi** caller có scope khác `null` — tức mọi publisher — nên nhánh mới phải tự quyết định, không rơi xuống nhánh cũ ([R11](./research.md))
- [ ] T072 🔴 [US3] Thêm phép đối chiếu kênh vào `resourceEligibility` tại `src/routes/execution-authorization/execution-authorization.service.ts:774`: `release.type = PRIVATE` thì đòi `access.channel = PRIVATE` **và** `release.id = product.betaReleaseId`; `release.type = PUBLIC` thì đòi `access.channel = PUBLIC`. Nhánh chủ sở hữu phải xử lý được `access` rỗng mà vẫn cho qua ([R10](./research.md))
- [ ] T073 [US3] Seed permission cho `GET /launcher/beta-products` trong `src/seed/create-permissions.ts`, scope `OWN`
- [ ] T074 🔴 [US3] **Test bắt buộc** — bốn tổ hợp cách ly kênh, mỗi tổ hợp chạy ở **cả hai cửa** (tải gói và cấp phiên chạy), tức **12 phép kiểm**, trong `src/routes/private-beta/test/channel-isolation.local.spec.ts`: quyền PUBLIC × bản công khai (qua), PUBLIC × bản dùng thử (chặn), PRIVATE × bản dùng thử hiện hành (qua), PRIVATE × bản dùng thử **cũ** (chặn), PRIVATE × bản công khai (chặn), **publisher khác × bản dùng thử của người ta (chặn)** — ca cuối dễ bỏ sót nhất ([quickstart.md](./quickstart.md) Bước 6)

---

## Phase 6: User Story 4 — Thư báo kết quả dựng bản (P2)

**Mục tiêu**: Publisher nhận thư khi có **kết quả nghiệp vụ** — workflow sai, đóng gói hỏng,
hoặc thành công. Lỗi hạ tầng thoáng qua **không** sinh thư.

**Kiểm độc lập**: Cho một workflow cố ý sai đi qua dây chuyền, kiểm thư đến đúng một lần kèm
danh sách lỗi; giao lại cùng thông điệp và kiểm **không** có thư thứ hai.

- [ ] T075 [P] [US4] Viết mẫu thư "workflow sai" trong `src/shared/notification-templates/private-beta-invalid.email.tsx` — kèm danh sách lỗi quét, cắt ở số lượng trần, **không** chứa khoá nội dung, thông tin xác thực, workflow thô hay email người được mời (FR-055)
- [ ] T076 [P] [US4] Viết mẫu thư "đóng gói hỏng" trong `src/shared/notification-templates/private-beta-build-failed.email.tsx` — thông báo chung, không chi tiết kỹ thuật nội bộ
- [ ] T077 [P] [US4] Viết mẫu thư "bản dùng thử sẵn sàng" trong `src/shared/notification-templates/private-beta-ready.email.tsx` — kèm số hiệu phiên bản
- [ ] T078 [US4] Thêm ba phương thức gửi tương ứng vào `src/shared/services/email.service.tsx`, mỗi phương thức truyền `idempotencyKey = "private-beta:<submissionId>:<scanAttempt>:<loại thư>"` theo mẫu đã có ở `sendReportNotification` (FR-054)
- [ ] T079 [US4] Gọi thư "workflow sai" và "sẵn sàng" từ `src/routes/private-beta/post-scan.service.ts`, gọi thư "đóng gói hỏng" từ chỗ xử lý `BuildOutcome.INVALID`. **KHÔNG** sửa `src/shared/infrastructure/queue/kafka/kafka.provider.ts` (quyết định #15)
- [ ] T080 [US4] **Không** viết mẫu thư cho lỗi hạ tầng khi quét (FR-051). `ConsumedMessage` không mang số lượt thử và provider truyền đúng một đối tượng không đổi qua mọi lượt, nên không có cách nào biết lượt nào là cuối ([R7](./research.md)). Thêm một bình luận tại chỗ ghi lý do để người sau không "bổ sung cho đủ"
- [ ] T081 [US4] Chạy [quickstart.md](./quickstart.md) Bước 8, **8a-bis**, 8a, 8b, **8c**: đặc biệt 8c — quét hỏng vì hạ tầng rồi bấm Build lại phải **được chấp nhận**, không trả `409` (FR-008c)

---

## Phase 7: User Story 5 — Huỷ lời mời và thu hồi quyền (P3)

**Mục tiêu**: Publisher huỷ được lời mời chưa ai bấm, thu hồi được quyền đã cấp. Phiên đang
chạy để hết hạn tự nhiên.

**Kiểm độc lập**: Gửi lời mời rồi huỷ, kiểm người nhận không chấp nhận được nữa; chấp nhận một
lời mời khác rồi thu hồi, kiểm không xin được phiên chạy mới.

- [ ] T082 [P] [US5] Viết `DELETE /invitations/:invitationId` trong `src/routes/private-beta/private-beta.controller.ts` — `204` khi thành công; `404` cho cả "không tồn tại" lẫn "không thuộc sản phẩm của caller" (dùng `403` sẽ xác nhận lời mời có thật); `409` khi đã chấp nhận (FR-041, FR-044)
- [ ] T083 [P] [US5] Viết `GET /products/:productId/private-entitlements` có phân trang trong `src/routes/private-beta/private-beta.controller.ts`, **chỉ** trả dòng `channel = PRIVATE` — quyền đã mua của cùng người trên cùng sản phẩm không xuất hiện ở đây
- [ ] T084 🔴 [US5] Viết `DELETE /products/:productId/private-entitlements/:entitlementId` trong `src/routes/private-beta/private-beta.service.ts`: thân yêu cầu bắt buộc `reason`, đặt `status = REVOKED` và ghi vết kiểm toán. Mệnh đề `404` **phải** gồm điều kiện `channel = PRIVATE` — thiếu nó, publisher thu hồi được quyền **đã mua** của khách hàng (FR-042)
- [ ] T085 [US5] Khẳng định FR-043 chạy sẵn, **không** viết thêm: `evaluateUsage` tại `src/routes/entitlement/entitlement.service.ts:365` đã trả `REVOKED` và `lockForAuthorization` đã từ chối khi không `usable`. Phần "không ngắt phiên đang chạy" cũng miễn phí vì không có cơ chế ngắt nào tồn tại ([R10](./research.md)). Thêm ca kiểm chứng minh thay vì thêm code
- [ ] T086 [US5] Seed permission cho ba route huỷ/liệt kê/thu hồi trong `src/seed/create-permissions.ts`, scope `OWN`

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T087 🔴 Chạy [quickstart.md](./quickstart.md) Bước 9 — **không hồi quy luồng công khai**: submit công khai quét sạch vẫn dừng ở `READY_FOR_REVIEW` **chờ admin**, không tự chấp nhận; admin duyệt vẫn dựng và phát hành như trước; `GET /launcher/products` **không** thấy bản dùng thử; mua hàng vẫn tạo quyền `PUBLIC`/`ORDER`; đối soát doanh thu **không** thấy `PRIVATE_SHARE` (FR-057, SC-005, SC-009)
- [ ] T088 Chạy `npm run test -- submission-review` — nhánh tự chấp nhận nằm ngay cạnh đường admin duyệt, sửa nhầm nhánh là bỏ mất bước duyệt của chợ mà không ai phát hiện cho tới khi một sản phẩm chưa duyệt lên chợ ([R5](./research.md))
- [ ] T089 Chạy cổng chất lượng: `npm run lint`, `npm run test`, `npm run build`. Không dùng `--no-verify` (Nguyên tắc IV)
- [ ] T090 Chạy lại [quickstart.md](./quickstart.md) Bước 5 trên bản `dist` (`npm run start:prod` + `npm run start:consumer:prod`) — `start:dev` dùng `tsx` không phát sinh siêu dữ liệu decorator nên **DTO không được xác thực**; nghiệm thu ở `start:dev` không chứng minh được gì về xác thực đầu vào ([R12](./research.md))
- [ ] T091 🔴 Chạy `npm run seed:permissions` rồi **xoá cache role-permission** — thiếu bước xoá cache thì route mới trả `403` cho tất cả, kể cả admin. Trước khi seed trên môi trường có dữ liệu thật, chạy `SELECT path, method, scope FROM "Permission" WHERE path LIKE '%invitation%'` — permission trùng path là **cặp scope** (`NULL` = không giới hạn vs `OWN`), xoá nhầm là nâng quyền ([quickstart.md](./quickstart.md) Bước 12)
- [ ] T092 Ghi báo cáo triển khai vào cuối `specs/017-private-beta-share/tasks.md` theo quy ước của repo: file đã sửa, hai migration và thứ tự áp, 8 permission mới, 9 route, lệnh kiểm thử và **kết quả thật** — không ghi "giả định pass"

---

## Dependencies & Execution Order

### Phase Dependencies

```text
Phase 1 (Setup)
   └─► Phase 2 (Foundational) ──── 🔴 BLOCKING, T028 là cổng chặn
          ├─► Phase 3 (US1 — dựng bản)          🎯 MVP
          │      ├─► Phase 4 (US2 — mời/chấp nhận)
          │      │      ├─► Phase 5 (US3 — thư viện/tải/chạy)
          │      │      └─► Phase 7 (US5 — huỷ/thu hồi)
          │      └─► Phase 6 (US4 — thư báo)
          └─────────────────► Phase 8 (Polish)
```

### User Story Dependencies

| Story | Phụ thuộc | Lý do |
|---|---|---|
| US1 | Phase 2 | Cần schema và kiểm toán quyền xong |
| US2 | US1 | FR-030 chặn mời khi chưa có bản dùng thử |
| US3 | US1 (nhánh OWNER) · US2 (nhánh INVITATION) | Nhánh chủ sở hữu kiểm được ngay sau US1 |
| US4 | US1 | Thư gắn vào dây chuyền dựng bản |
| US5 | US2 | Phải có lời mời và quyền để huỷ/thu hồi |

**US3 kiểm được một nửa sau US1**: nhánh `OWNER` không cần lời mời nào.

### Parallel Opportunities

- **Phase 2.4**: T021–T026 chạy song song (khác vị trí, không phụ thuộc nhau). T020 nên làm **trước** vì nó là đường mua hàng.
- **Phase 3**: T029, T030, T034 song song (ba file khác nhau).
- **Phase 6**: T075, T076, T077 song song (ba mẫu thư độc lập).
- **Phase 7**: T082, T083 song song.
- **US4 song song với US2/US3**: thư báo chỉ gắn vào dây chuyền dựng bản, không đụng module lời mời.

---

## Parallel Example: Phase 2.4

```text
# T020 làm TRƯỚC, một mình — đường mua hàng
T020  entitlement.repo.ts:372  ON CONFLICT

# rồi sáu task này song song:
T021  entitlement.repo.ts:157   T024  entitlement.repo.ts:250
T022  entitlement.repo.ts:170   T025  entitlement.repo.ts:337
T023  entitlement.repo.ts:224   T026  launcher.repo.ts:64

# rồi T027 (service) → T028 (cổng chặn)
```

---

## Implementation Strategy

### MVP: dừng sau Phase 3

Hết Phase 3 là publisher **dựng được bản dùng thử riêng tư** — tự nó đã có giá trị: một bản
đóng gói đi hết dây chuyền mà không phải lên chợ, không phải viết mô tả, không phải chờ duyệt.
Chưa chia sẻ được cho ai, nhưng là một lát cắt hoàn chỉnh và kiểm được độc lập.

### Giao từng phần

1. **Phase 1–3** → publisher tự dựng và tự chạy thử (nhánh `OWNER` của US3 kiểm được luôn)
2. **Phase 4** → chia sẻ được cho người khác
3. **Phase 5** → người được mời tải và chạy được
4. **Phase 6** → publisher không phải ngồi canh
5. **Phase 7** → gỡ được khi gửi nhầm
6. **Phase 8** → chứng minh không hồi quy

### Nguyên tắc không thương lượng

| | |
|---|---|
| **Không sang Phase 3 khi T028 đỏ** | Sai ở đó là **sai tiền**, và không có bước nào khác bắt được |
| **Bảy vị trí kiểm toán là bảy task** | Gộp lại là bỏ sót, mà bỏ sót thì im lặng |
| **T041 + T042 đi cùng nhau** | Bất biến `ALREADY_DONE` sống trong một câu `if`; không có test thì người sau xoá nhầm |
| **Nhánh `PUBLIC` giữ nguyên từng ký tự** | T026, T031, T032, T045, T068, T071 đều có nhánh công khai phải không đổi |
| **Seed permission trong cùng thay đổi** | Nguyên tắc II; thiếu là route trả 403 cho tất cả |

### Mười sáu task đáng sợ nhất

Đánh dấu 🔴 trong danh sách: **T020** (đường mua hàng), **T028** (cổng chặn), **T038** (số hiệu
phiên bản), **T040**–**T042** (tự chấp nhận và bất biến của nó), **T046** (chống lùi con trỏ),
**T060**–**T061** (giao dịch chấp nhận và `grantedById`), **T068**, **T071**, **T072**,
**T074** (cách ly kênh), **T084** (thu hồi nhầm quyền đã mua), **T087** (không hồi quy),
**T091** (seed và cache permission).

Chín trong số đó **không gãy lúc biên dịch**.

---

## Kết quả Phase 1–2 (2026-12-16, nhánh `feat/private-beta-share`)

**28/92 task. Chưa commit.** Build, lint, test, drift — tất cả xanh.

### Cổng chất lượng

| | |
|---|---|
| `npm run build` | exit 0 |
| `npm run lint` | exit 0 (chỉ warning, đều ở file không đụng tới) |
| `npm test` | **500 passed**, 23 skipped, 0 failed |
| `migrate diff` | `No difference detected` |

### T028 — chạy thật, không phải mock

`npm test` mock Prisma nên **không chạm SQL thô**. Đã viết script gọi **chính tagged template**
của bốn method đã sửa, trên PostgreSQL 17.12 thật với dữ liệu nền đầy đủ (User → PublisherAccount
→ Project → Product → ProductOffer → Order). **13/13 PASS**:

```text
PASS  upsertFromOrder lần 1 tạo được dòng
PASS  upsertFromOrder lần 2 UPDATE cùng dòng (cùng id)
PASS  vẫn đúng 1 dòng sau 2 lượt mua
PASS  dòng mua hàng mang channel PUBLIC / ORDER
PASS  findByCustomerProductForUpdate(PUBLIC) thấy dòng
PASS  findByCustomerProductForUpdate(PRIVATE) KHÔNG thấy
PASS  findUsage(PUBLIC) thấy dòng
PASS  findUsage(PRIVATE) KHÔNG thấy
PASS  hai kênh cùng tồn tại trên một (user, product)
PASS  findByCustomerProductForUpdate(PRIVATE) giờ thấy đúng dòng riêng tư
PASS  hai lượt tra hai kênh trả về HAI dòng khác nhau
PASS  thư viện công khai chạy được (không lỗi SQL)
PASS  thư viện công khai KHÔNG chứa sản phẩm chỉ có quyền riêng tư
```

Bốn dòng giữa chính là **SC-007** chứng minh bằng dữ liệu: một người giữ song song quyền đã mua
và quyền dùng thử, hai dòng riêng biệt, không dòng nào bị ghi đè.

### Bốn thứ tìm được khi thực hiện, không có trong plan

| # | Phát hiện | Hệ quả |
|---|---|---|
| 1 | **Migration Prisma KHÔNG chạy trong transaction.** Lần áp đầu hỏng giữa chừng và để lại enum + cột + khoá `Entitlement` đã đổi, còn `Invitation` thì chưa có. | Viết lại migration B thành **idempotent** (`IF NOT EXISTS`, `DO $$ … EXCEPTION WHEN duplicate_object`). Tính idempotent được chứng minh bằng chính ca thật: lần chạy sau áp sạch đè lên trạng thái nửa vời. |
| 2 | **`WorkflowRevision_project_draftVersion_key` là unique CONSTRAINT, còn `Entitlement_customerId_productId_key` chỉ là unique INDEX.** | `DROP INDEX` hỏng với cái đầu — phải `ALTER TABLE … DROP CONSTRAINT`. Hai thứ không đối xứng. Tài liệu v3 §3.2 có dặn kiểm điều này; plan của tôi bỏ qua. |
| 3 | **Prisma sinh `DropIndex` TRƯỚC `AlterTable`** — đúng cái cửa sổ mất ràng buộc mà data-model cấm. | Xếp lại tay. Lo ngại trong data-model mục 5 là thật, không phải lý thuyết. |
| 4 | **Prisma hỗ trợ `@@unique(…, where: raw(…))`** (preview `partialIndexes` đã bật sẵn). | Hai chỉ mục bộ phận khai báo thẳng trong `schema.prisma` thay vì SQL viết tay ⇒ `migrate diff` không báo lệch. |

### Đính chính con số của chính plan

Plan ghi **"7 vị trí SQL thô gãy lặng lẽ"**. Sai. Con số đó đếm theo *câu lệnh chạm bảng*, không
theo *câu lệnh lọc bằng khoá cũ*. Đọc từng thân hàm cho ra:

| Vị trí | Có ảnh hưởng? |
|---|---|
| `upsertFromOrder` (`ON CONFLICT`) | ✅ **có** — đường mua hàng |
| `findByCustomerProductForUpdate` | ✅ **có** — `rows[0]` thành bất định khi có hai kênh |
| `findUsage` | ✅ **có** |
| `launcher.repo.listForCustomer` | ✅ **có** |
| `lockByIdForUpdate` | ❌ không — `WHERE id`, khoá chính |
| `overwriteFromAdminGrant` | ❌ không — `WHERE id` |
| `revoke` | ❌ không — `WHERE id` |

**4 vị trí thật.** Thêm `findForOrderSummary` dùng khoá ghép Prisma nên TypeScript bắt được
(nhóm A). Tổng cộng TypeScript bắt **4 lỗi biên dịch**, nhiều hơn 1 cái plan dự đoán — ba cái
thừa là do schema Zod `EntitlementGrantSourceSchema` chưa có `PRIVATE_SHARE`.

### Rủi ro deploy chưa xử lý

Phát hiện #1 có hệ quả cho production mà **plan chưa nói**: nếu migration B hỏng giữa chừng trên
production, `Entitlement` sẽ có khoá ba cột trong khi **app cũ vẫn đang chạy** với mệnh đề
`ON CONFLICT` hai cột — tức **mọi lượt mua hàng trả lỗi** cho tới khi container app được thay.
Cửa sổ này tồn tại do thứ tự deploy bắt buộc (migrate trước, thay app sau) và **không** khử được
bằng cách xếp lại câu lệnh.

Cách khử thật sự là deploy hai nhịp: nhịp 1 thêm cột + khoá ba cột **nhưng giữ cả khoá hai cột**
và lên app mới; nhịp 2 mới bỏ khoá hai cột. Chưa làm — cần chủ repo quyết.

### File đã sửa

```text
prisma/schema.prisma
prisma/migrations/20261216090000_private_beta_enum_value/migration.sql   (mới)
prisma/migrations/20261216100000_private_beta/migration.sql              (mới)
src/shared/constants/release-channel.constant.ts                         (mới)
src/shared/constants/entitlement.constant.ts
src/entities/entitlement.model.ts
src/routes/entitlement/entitlement.repo.ts
src/routes/entitlement/entitlement.service.ts
src/routes/launcher/launcher.repo.ts
src/routes/execution-authorization/execution-authorization.service.ts    (truyền PUBLIC)
src/routes/product/product.service.ts                                    (truyền PUBLIC)
src/routes/static/static.controller.ts                                   (truyền PUBLIC)
```

Ba file cuối chỉ truyền `PUBLIC` để **giữ nguyên hành vi**; Phase 5 mới làm chúng phân biệt kênh.

### Nghiệm thu HTTP trên bản `dist` (2026-12-16)

Probe SQL ở trên chỉ chứng minh tầng repo. Đây là lượt chạy **toàn bộ stack**: app dựng từ
`dist` (không phải `start:dev`), gọi qua HTTP thật.

| Kiểm | Kết quả |
|---|---|
| App boot từ `dist` | ✅ 4 giây, **không lỗi DI** — không dính bẫy `@Transactional` thiếu inject |
| DTO validation hoạt động | ✅ `POST /auth/login` từ chối key lạ (`Unrecognized key: "email"`) — xác nhận `dist` emit decorator metadata |
| `GET /products` | ✅ 200 |
| `GET /entitlements/me` | ✅ 200 |
| `GET /launcher/products` (truy vấn **đã sửa**) | ✅ 200 |
| **`POST /orders` — mua hàng thật** | ✅ **`status: PAID`** |
| Ví người mua | ✅ 100000 → 99000 |
| Ví bán của publisher | ✅ +700 (hoa hồng 3000 bps) |
| Bút toán ví | ✅ 3 dòng |
| Mua lại cùng offer | ✅ 409 `EntitlementStillActive` — **hành vi không đổi** |
| `POST /admin/entitlements/grant` | ✅ 200 |

**Ba đường ghi quyền, mỗi đường đúng kênh và đúng ràng buộc kiểm tra:**

```text
PUBLIC  | ORDER         | grantedById NULL
PRIVATE | PRIVATE_SHARE | grantedById NULL
PUBLIC  | ADMIN_GRANT   | grantedById CÓ
```

`GET /entitlements/me` trả **cả hai** dòng của cùng một người trên cùng một sản phẩm, với
`grantSource` đúng cho từng dòng — tức schema Zod mở rộng cũng chạy đúng. Thiếu bước mở rộng đó
thì route này đã trả 500.

Dữ liệu kiểm thử đã dọn sạch; app đã dừng.

**Chưa kiểm được ở tầng HTTP**: `listForCustomer` loại bản riêng tư — cần một `ProductRelease`
đã phát hành kèm gói thật, chưa dựng. Điều này **đã được chứng minh ở tầng repo** (probe mục
trên, hai phép kiểm cuối).

---

## Kết quả Phase 3 (2026-12-16)

**51/92 task.** Build, lint, test, drift — xanh. **Chưa commit.**

| Cổng | Kết quả |
|---|---|
| `npm run build` | exit 0 |
| `npm run lint` | exit 0 |
| `npm test` | **510 passed** (+10 từ test bất biến mới), 0 failed |
| `migrate diff` | `No difference detected` |

### E2E chạy thật — publisher dựng được bản dùng thử

Dựng đủ dữ liệu nền (publisher + điều khoản + quyền OWN + project + draft workflow hợp lệ),
chạy app và consumer từ `dist`, gọi qua HTTP thật.

```text
POST /projects/:id/beta/build        → 202
  Submission #1  REJECTED  FAILED_VALIDATION  0.0.1-beta.1
  Submission #2  APPROVED  PASSED             0.0.1-beta.2   ← TỰ chấp nhận, không admin
  Submission #3  APPROVED  PASSED             0.0.1-beta.3

ProductRelease  0.0.1-beta.2  PUBLISHED  hiện hành: false
ProductRelease  0.0.1-beta.3  PUBLISHED  hiện hành: true    ← con trỏ chuyển đúng
Product         status=DRAFT  slug=NULL  currentReleaseId=NULL  ← kênh công khai KHÔNG bị chạm
WorkflowRevision  2 dòng, CÙNG draft v1, đều PRIVATE          ← chỉ mục bộ phận hoạt động
Static          617fa14b-…-0.0.1-beta.2.a2m                   ← không có chữ "null"
GET /projects/:id/beta → 200, currentBeta + packageHash + activeBuild
```

Số hiệu nhảy từ `beta.1` sang `beta.2` vì lượt #1 trượt — đúng FR-007b, và chứng minh phiên bản
sinh từ `Submission.number` chứ không phải từ số bản phát hành.

### Lỗ hổng E2E tìm ra, không task nào có

**Trình quét kiểm lại ảnh chụp bằng schema CÔNG KHAI.**
`submission-scanner.service.ts` `checkSnapshotIntegrity` parse `productSnapshot` và
`releaseRequest` bằng `ProductSubmissionSnapshot` / `ReleaseRequestSnapshot`. Bản riêng tư
không có `slug` và mang hậu tố `-beta.N`, nên **mọi lượt dựng riêng tư đều trượt** với
`PRODUCT_SNAPSHOT_INVALID` + `RELEASE_REQUEST_INVALID`. Đây đúng hạng lỗi của [R2](./research.md)
nhưng ở một nơi khác. Đã tách nhánh theo kênh; `ScanTarget` nay chiếu thêm cột `type`.

Lỗi này **không** lộ ra ở build, lint hay 510 unit test. Chỉ e2e bắt được.

### Lỗ hổng advisor tìm ra khi đọc kế hoạch

**Bản riêng tư lọt vào hàng chờ duyệt của admin.** `persistScanOutcome` đẩy
`PENDING_SCAN → READY_FOR_REVIEW` **vô điều kiện**, và cả `submission-review.repo` lẫn
`buildScopeWhere` đều không lọc theo kênh. Khi bước hậu-quét hỏng, dòng riêng tư **nằm lại** ở
`READY_FOR_REVIEW` và admin duyệt được — việc đó sẽ phát một thông điệp dựng bản công khai cho
một lượt dựng riêng tư. Đã khoá cả ba đường admin về `type = PUBLIC`.

### Ba sai lệch so với spec, ghi rõ để không ai "sửa lại"

| Spec nói | Thực tế làm | Lý do |
|---|---|---|
| FR-006: `reviewContext` **rỗng** | Điền chuỗi giữ chỗ | `SubmissionReviewContextSnapshot` bắt buộc `min(1)` trên hai trường. `{}` không parse được. |
| T049: mở rộng `POST /submissions` với `type` | Route riêng `POST /projects/:id/beta/build` | Thân công khai đòi `productId` + `releaseRequest` + `reviewContext` + header `Idempotency-Key`; thân riêng tư đòi `projectId` + `changelog`. Hợp nhất thành union sẽ bắt một nửa trường vô nghĩa cho mỗi nhánh. |
| T039: min version lấy từ `SystemSetting` | Hằng số `0.0.0` | Không có khoá `SystemSetting` nào như vậy; thêm cần registry + dòng migration + kiểm khởi động. Chủ repo chốt 2026-12-16. **Rủi ro đã biết**: khai báo tương thích rộng hơn sự thật — người test dùng client cũ sẽ hỏng lúc chạy thay vì được báo cập nhật. |

### Còn nợ trong Phase 3

- **T048** — thu dọn gói của bản dùng thử cũ (xoá R2 + Static, giữ row). Chưa làm: bản `beta.2`
  vẫn giữ nguyên gói sau khi `beta.3` lên.
- **Quyền OWN cho PUBLISHER**: seeder tự quét controller nhưng **chỉ sinh scope NULL** (admin).
  Hai permission mới đã vào với scope NULL. Dòng `OWN` cho PUBLISHER đi theo quy trình riêng của
  repo — đúng món nợ `feat/seed-permissions` còn treo. E2E ở trên phải cấp tay.

### T052 + T053 — hai bước nghiệm thu BỊ BỎ SÓT, nay đã chạy (2026-12-16)

Báo cáo Phase 3 ở trên **đánh dấu T052/T053 xong trong khi chỉ làm một nửa**: ba lượt dựng đều
là riêng tư và đều tuần tự, nên hai thứ quan trọng nhất chưa được chứng minh. Đã trả dấu về
chưa-xong rồi chạy thật.

**T053 — chốt chặn chống lùi con trỏ (FR-018a/b), 7/7 PASS.** Gọi chính
`setBetaReleaseIfNewer` trên PostgreSQL thật:

```text
PASS  con trỏ bắt đầu rỗng
PASS  lượt mới (number=2) đặt được con trỏ
PASS  con trỏ trỏ vào beta.2
PASS  lượt cũ (number=1) KHÔNG đặt được con trỏ      ← ca FR-018a tồn tại vì nó
PASS  con trỏ VẪN trỏ vào beta.2 — không lùi
PASS  bản phát hành cũ vẫn PUBLISHED, không bị coi là lỗi
PASS  số hiệu BẰNG cũng không đẩy được con trỏ
```

Kiểm trực tiếp hàm thay vì cố dựng đua: một cuộc đua thật không tái hiện được đáng tin, còn
phép kiểm này chứng minh đúng điều kiện mà chốt chặn dựa vào.

**T052 — cùng phiên bản nháp cho cả hai kênh (FR-008a/b), qua HTTP thật:**

```text
build private tu draft v1            → 202, revision v1 PRIVATE
submit CÔNG KHAI cùng draft v1       → 201  ← đây là ca TRƯỚC ĐÂY SẼ GÃY
submit CÔNG KHAI lần hai cùng v1     → 409 WorkflowRevisionAlreadyExists  ← luật cũ còn nguyên

revision v1 PRIVATE  +  revision v1 PUBLIC   ← cùng tồn tại
submission #1 PRIVATE APPROVED               ← tự chấp nhận
submission #2 PUBLIC  READY_FOR_REVIEW       ← VẪN chờ admin
```

Dòng cuối là bằng chứng phụ cho **FR-057**, hàng nguy hiểm nhất của quickstart Bước 9: nhánh tự
chấp nhận **không** rò sang luồng công khai.

**Kiểm luôn lỗ hổng advisor tìm ra:**

| Kiểm | Kết quả |
|---|---|
| Admin xem danh sách submission | 1 dòng — chỉ bản công khai, bản riêng tư **vô hình** |
| Admin duyệt bản riêng tư trực tiếp bằng id | **404** `SubmissionNotFound` |
| Admin duyệt bản công khai | **200** |

Sau dọn dẹp: 0 Submission, 0 Product, 0 permission OWN. Build/lint/test vẫn xanh (510 passed).

### T048 — thu dọn gói beta cũ (2026-12-16)

Món nợ cuối của Phase 3. **Phase 3 nay trọn vẹn: 52/92 task.**

Con trỏ cũ được giữ lại từ `lockProductForPublication` và trả ra khỏi giao dịch phát hành;
việc thu dọn chạy **sau commit**, vì không lệnh mạng nào được chạy khi giao dịch còn giữ khoá
dòng.

**Thứ tự khác với [R8](./research.md), có chủ đích.** Kế hoạch ghi: xoá đối tượng → gỡ tham
chiếu → xoá bản ghi tệp. Cài đặt làm ngược hai bước đầu:

```text
1. giao dịch ngắn: khoá bản phát hành cũ, gỡ packageStaticId, đặt disabledAt
2. xoá đối tượng trên kho lưu trữ
3. xoá bản ghi tệp (xoá mềm, theo đúng deleteStatic sẵn có)
```

Sập giữa chừng theo thứ tự này để lại **một bản phát hành đã vô hiệu không có gói** — đúng
trạng thái đích. Theo thứ tự của R8, nó để lại một bản phát hành còn sống trỏ vào một đối tượng
đã biến mất.

Câu `UPDATE` gỡ tham chiếu có điều kiện đầy đủ: đúng bản phát hành, đúng `Static`, `type`
riêng tư, `PUBLISHED`, chưa vô hiệu, và **không** được trỏ bởi `betaReleaseId` hay
`currentReleaseId` — giữa lúc con trỏ chuyển và lúc thu dọn chạy, một lượt dựng mới hơn hoặc
một admin có thể đã can thiệp.

Thu dọn hỏng **không** làm lượt dựng thất bại (FR-016): bản beta mới đã phát hành và dùng được,
còn một gói bỏ lại chỉ tốn dung lượng. Bản ghi `Static` vẫn giữ tên đối tượng nên lần dọn sau
còn hoàn tất được.

**Chạy thật, hai lượt dựng liên tiếp:**

```text
sau build#1   release 0.0.1-beta.1 | static=b2640896… | disabled=NULL
sau build#2   release 0.0.1-beta.1 | static=NULL      | disabled=CÓ | status=PUBLISHED
              release 0.0.1-beta.2 | static=6bbe83f0… | disabled=NULL
              row ProductRelease: 2  ← giữ lại, không xoá (khoá ngoại ExecutionLease)
              con trỏ beta → 0.0.1-beta.2
              Static CŨ : deletedAt=2026-12-16 09:55:26   ← đã thu hồi
              Static MỚI: chưa xoá
```

Log consumer: `Retired superseded private beta package releaseId=6fe63bab…`.

**Một hiểu nhầm của chính tôi khi kiểm**: truy vấn đầu dùng `exists(...)` nên báo bản ghi cũ
"vẫn còn". `deleteStatic` của repo là **xoá mềm**; phải đọc `deletedAt` mới đúng. Code không
sai, phép kiểm sai.

---

## Phase 3 KẾT THÚC — 52/92 task

| Cổng | Kết quả |
|---|---|
| `npm run build` | exit 0 |
| `npm run lint` | exit 0 |
| `npm test` | **510 passed**, 0 failed |
| `migrate diff` | `No difference detected` |
| Dọn dẹp | 0 Product, 0 Static, 0 permission OWN |

Sẵn sàng cho Phase 4 (US2 — mời và chấp nhận, 14 task).

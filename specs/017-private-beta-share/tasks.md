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

- [~] T049 [US1] **CỐ TÌNH KHÔNG LÀM** (xem bảng sai lệch Phase 3) — Mở rộng thân yêu cầu `POST /submissions` nhận `type: "PRIVATE"` trong `src/routes/submission/submission.dto.ts` và controller tương ứng — thân hiện tại **không đổi một ký tự** khi `type` vắng mặt hoặc `PUBLIC`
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

- [x] T054 [P] [US2] Viết `src/routes/private-beta/private-beta.repo.ts` phần lời mời: tạo, tìm lời mời đang chờ theo `(receiverId, productId)`, khoá dòng để chấp nhận, liệt kê theo người nhận và theo sản phẩm
- [x] T055 [US2] Viết `POST /products/:productId/invitations` trong `src/routes/private-beta/private-beta.service.ts`: nhận `email` + `startsAt` + `expiresAt` **tuyệt đối**; từ chối email chưa đăng ký (FR-027), người nhận không có Customer account đang hoạt động (FR-028), tự mời chính mình (FR-029), sản phẩm chưa có bản dùng thử (FR-030), `expiresAt ≤ startsAt` hoặc trong quá khứ (FR-031) — **bốn mã lỗi 422 khác nhau**, không gộp
- [x] T056 [US2] Phản hồi tạo lời mời **không chứa email** người nhận (`src/routes/private-beta/private-beta.model.ts`) — trả lại biến route thành máy dò tài khoản
- [x] T057 [US2] Thêm giới hạn tần suất cho route tạo lời mời trong `src/routes/private-beta/private-beta.controller.ts` — route này cho biết một email có tồn tại trong hệ thống hay không
- [x] T058 [US2] Xử lý mời trùng trong `src/routes/private-beta/private-beta.service.ts`: cùng người cùng sản phẩm trả về lời mời đang treo (`200`) và gửi lại thư, **không** tạo bản ghi thứ hai; bắt lỗi khoá duy nhất bộ phận `Invitation_pending_receiver_product_key` và tải lại dòng thắng (FR-033)
- [x] T059 [P] [US2] Viết `GET /invitations/me` có phân trang trong `src/routes/private-beta/private-beta.controller.ts`, chỉ trả `status = PENDING` kèm tên người gửi, tên sản phẩm và hai mốc (FR-035)
- [x] T060 🔴 [US2] Viết `POST /invitations/:id/accept` trong `src/routes/private-beta/private-beta.service.ts`: khoá dòng lời mời **trước** khi đọc trạng thái; tạo quyền kênh riêng tư và chuyển `ACCEPTED` trong **cùng một giao dịch** (FR-036). Chấp nhận đồng thời chỉ tạo **một** quyền (FR-037); chấp nhận lại trả đúng kết quả cũ cho người nhận hợp lệ (FR-038); kiểm lại tư cách người nhận tại bước này (FR-039)
- [x] T061 🔴 [US2] Bản ghi quyền tạo ra phải có `channel = PRIVATE`, `grantSource = PRIVATE_SHARE`, **`grantedById = NULL`**, và `grantSnapshot = { schemaVersion, invitationId, senderId, productId, acceptedAt }`. `grantedById` phải rỗng vì `Entitlement_granted_by_check` là **tương đương hai chiều** — đã đo, ghi người gửi vào đó làm lệnh ghi hỏng lúc chạy ([R15](./research.md))
- [x] T062 [US2] Đường chấp nhận **không dùng lại** `EntitlementService.grant()` — phương thức đó ném `EntitlementProductNotActiveException` khi sản phẩm không `ACTIVE`, mà sản phẩm chỉ có bản dùng thử thì ở `DRAFT`. Tự ghi bản ghi quyền trong `src/routes/private-beta/private-beta.repo.ts` ([R13](./research.md))
- [x] T063 [US2] Khẳng định đường chấp nhận trong `src/routes/private-beta/private-beta.service.ts` **không** gọi sang `src/routes/order/`, `src/routes/wallet/` hay bất kỳ dịch vụ thương mại nào — không đơn hàng, không bút toán ví, không hoa hồng (FR-040)
- [x] T064 [P] [US2] Viết mẫu thư mời trong `src/shared/notification-templates/private-beta-invitation.email.tsx`: tên người gửi, tên sản phẩm, khoảng thời gian truy cập, và nói rõ workflow đã được **kiểm tự động**, **chưa** qua admin duyệt công khai. **Không** chứa khoá nội dung, liên kết tải, hay thông tin tài khoản nào khác (FR-055)
- [x] T065 [US2] Thêm phương thức gửi thư mời vào `src/shared/services/email.service.tsx` với `idempotencyKey = "private-beta-invite:<invitationId>"`, và gọi nó từ `src/routes/private-beta/private-beta.service.ts` cả khi tạo lời mời mới lẫn khi trả lại lời mời đang treo ở T058 (FR-034)
- [x] T066 [US2] Seed permission cho ba route `POST /products/:productId/invitations`, `GET /invitations/me`, `POST /invitations/:id/accept` trong `src/seed/create-permissions.ts`, scope `OWN`
- [x] T067 [US2] Chạy [quickstart.md](./quickstart.md) Bước 5d và **6a**: kiểm một người vừa mua vừa được mời có **đúng hai dòng** quyền, cả hai còn nguyên hạn, không dòng nào bị ghi đè (SC-007)

---

## Phase 5: User Story 3 — Tải và chạy bản dùng thử (P2)

**Mục tiêu**: Người được mời thấy bản dùng thử ở Launcher, tải được, chạy được. Publisher thấy
bản của chính mình mà không cần lời mời.

**Kiểm độc lập**: Với tài khoản giữ quyền riêng tư, gọi thư viện bản dùng thử và kiểm chỉ thấy
đúng sản phẩm được mời; tải gói và xin phiên chạy thành công; rồi kiểm cùng tài khoản đó
**không** tải được gói của bản công khai cùng sản phẩm.

- [x] T068 🔴 [US3] Viết truy vấn thư viện bản dùng thử **RIÊNG** trong `src/routes/launcher/launcher.repo.ts` — **không sửa một ký tự** nào của `listForCustomer`. Hai nhánh hợp nhất: `INVITATION` (quyền `channel = PRIVATE`, `ACTIVE`, chưa thu hồi, `startsAt <= now < expiresAt`) và `OWNER` (caller sở hữu `PublisherAccount` của sản phẩm, **không cần** bản ghi quyền). Cả hai `JOIN ProductRelease ON pr.id = p."betaReleaseId"` nên chỉ bản hiện hành xuất hiện. **Không** lọc `p.status NOT IN ('DRAFT')` (FR-049)
- [x] T069 [US3] Áp cổng `hasActiveCustomer` **theo nhánh**, không ở đầu route, trong `src/routes/launcher/launcher.service.ts`: nhánh `INVITATION` giữ cổng, nhánh `OWNER` **bỏ qua**. Áp nguyên cổng đó sẽ khoá publisher ra khỏi thư viện beta của chính họ (FR-049b). Caller không thoả nhánh nào nhận danh sách **rỗng**, không phải `403`
- [x] T070 [US3] Viết route `GET /launcher/beta-products` trong `src/routes/launcher/launcher.controller.ts` trả `accessSource: "INVITATION" | "OWNER"` cùng `currentBeta` theo hình dạng ở [contracts](./contracts/private-beta-api.md) mục 6. Người vừa sở hữu vừa được mời chỉ thấy **một** mục, nhánh chủ sở hữu thắng
- [x] T071 🔴 [US3] Thêm nhánh gói riêng tư **ĐỨNG TRƯỚC** nhánh hiện tại trong `assertPackageFileAccess` tại `src/routes/static/static.controller.ts`: cho qua admin, cho qua chủ sở hữu sản phẩm, cho qua người giữ quyền `PRIVATE` còn hiệu lực **và** `release.id = product.betaReleaseId`; ngược lại `403`. Nhánh cũ cho qua **mọi** caller có scope khác `null` — tức mọi publisher — nên nhánh mới phải tự quyết định, không rơi xuống nhánh cũ ([R11](./research.md))
- [x] T072 🔴 [US3] Thêm phép đối chiếu kênh vào `resourceEligibility` tại `src/routes/execution-authorization/execution-authorization.service.ts:774`: `release.type = PRIVATE` thì đòi `access.channel = PRIVATE` **và** `release.id = product.betaReleaseId`; `release.type = PUBLIC` thì đòi `access.channel = PUBLIC`. Nhánh chủ sở hữu phải xử lý được `access` rỗng mà vẫn cho qua ([R10](./research.md))
- [x] T073 [US3] Seed permission cho `GET /launcher/beta-products` trong `src/seed/create-permissions.ts`, scope `OWN`
- [x] T074 🔴 [US3] **Test bắt buộc** — bốn tổ hợp cách ly kênh, mỗi tổ hợp chạy ở **cả hai cửa** (tải gói và cấp phiên chạy), tức **12 phép kiểm**, trong `src/routes/private-beta/test/channel-isolation.local.spec.ts`: quyền PUBLIC × bản công khai (qua), PUBLIC × bản dùng thử (chặn), PRIVATE × bản dùng thử hiện hành (qua), PRIVATE × bản dùng thử **cũ** (chặn), PRIVATE × bản công khai (chặn), **publisher khác × bản dùng thử của người ta (chặn)** — ca cuối dễ bỏ sót nhất ([quickstart.md](./quickstart.md) Bước 6)

---

## Phase 6: User Story 4 — Thư báo kết quả dựng bản (P2)

**Mục tiêu**: Publisher nhận thư khi có **kết quả nghiệp vụ** — workflow sai, đóng gói hỏng,
hoặc thành công. Lỗi hạ tầng thoáng qua **không** sinh thư.

**Kiểm độc lập**: Cho một workflow cố ý sai đi qua dây chuyền, kiểm thư đến đúng một lần kèm
danh sách lỗi; giao lại cùng thông điệp và kiểm **không** có thư thứ hai.

- [x] T075 [P] [US4] Viết mẫu thư "workflow sai" trong `src/shared/notification-templates/private-beta-invalid.email.tsx` — kèm danh sách lỗi quét, cắt ở số lượng trần, **không** chứa khoá nội dung, thông tin xác thực, workflow thô hay email người được mời (FR-055)
- [x] T076 [P] [US4] Viết mẫu thư "đóng gói hỏng" trong `src/shared/notification-templates/private-beta-build-failed.email.tsx` — thông báo chung, không chi tiết kỹ thuật nội bộ
- [x] T077 [P] [US4] Viết mẫu thư "bản dùng thử sẵn sàng" trong `src/shared/notification-templates/private-beta-ready.email.tsx` — kèm số hiệu phiên bản
- [x] T078 [US4] Thêm ba phương thức gửi tương ứng vào `src/shared/services/email.service.tsx`, mỗi phương thức truyền `idempotencyKey = "private-beta:<submissionId>:<scanAttempt>:<loại thư>"` theo mẫu đã có ở `sendReportNotification` (FR-054)
- [x] T079 [US4] Gọi thư "workflow sai" và "sẵn sàng" từ `src/routes/private-beta/post-scan.service.ts`, gọi thư "đóng gói hỏng" từ chỗ xử lý `BuildOutcome.INVALID`. **KHÔNG** sửa `src/shared/infrastructure/queue/kafka/kafka.provider.ts` (quyết định #15)
- [x] T080 [US4] **Không** viết mẫu thư cho lỗi hạ tầng khi quét (FR-051). `ConsumedMessage` không mang số lượt thử và provider truyền đúng một đối tượng không đổi qua mọi lượt, nên không có cách nào biết lượt nào là cuối ([R7](./research.md)). Thêm một bình luận tại chỗ ghi lý do để người sau không "bổ sung cho đủ"
- [x] T081 [US4] Chạy [quickstart.md](./quickstart.md) Bước 8, **8a-bis**, 8a, 8b, **8c**: đặc biệt 8c — quét hỏng vì hạ tầng rồi bấm Build lại phải **được chấp nhận**, không trả `409` (FR-008c)

---

## Phase 7: User Story 5 — Huỷ lời mời và thu hồi quyền (P3)

**Mục tiêu**: Publisher huỷ được lời mời chưa ai bấm, thu hồi được quyền đã cấp. Phiên đang
chạy để hết hạn tự nhiên.

**Kiểm độc lập**: Gửi lời mời rồi huỷ, kiểm người nhận không chấp nhận được nữa; chấp nhận một
lời mời khác rồi thu hồi, kiểm không xin được phiên chạy mới.

- [x] T082 [P] [US5] Viết `DELETE /invitations/:invitationId` trong `src/routes/private-beta/private-beta.controller.ts` — `204` khi thành công; `404` cho cả "không tồn tại" lẫn "không thuộc sản phẩm của caller" (dùng `403` sẽ xác nhận lời mời có thật); `409` khi đã chấp nhận (FR-041, FR-044)
- [x] T083 [P] [US5] Viết `GET /products/:productId/private-entitlements` có phân trang trong `src/routes/private-beta/private-beta.controller.ts`, **chỉ** trả dòng `channel = PRIVATE` — quyền đã mua của cùng người trên cùng sản phẩm không xuất hiện ở đây
- [x] T084 🔴 [US5] Viết `DELETE /products/:productId/private-entitlements/:entitlementId` trong `src/routes/private-beta/private-beta.service.ts`: thân yêu cầu bắt buộc `reason`, đặt `status = REVOKED` và ghi vết kiểm toán. Mệnh đề `404` **phải** gồm điều kiện `channel = PRIVATE` — thiếu nó, publisher thu hồi được quyền **đã mua** của khách hàng (FR-042)
- [x] T085 [US5] Khẳng định FR-043 chạy sẵn, **không** viết thêm: `evaluateUsage` tại `src/routes/entitlement/entitlement.service.ts:365` đã trả `REVOKED` và `lockForAuthorization` đã từ chối khi không `usable`. Phần "không ngắt phiên đang chạy" cũng miễn phí vì không có cơ chế ngắt nào tồn tại ([R10](./research.md)). Thêm ca kiểm chứng minh thay vì thêm code
- [x] T086 [US5] Seed permission cho ba route huỷ/liệt kê/thu hồi trong `src/seed/create-permissions.ts`, scope `OWN`

---

## Phase 8: Polish & Cross-Cutting Concerns

- [x] T087 🔴 Chạy [quickstart.md](./quickstart.md) Bước 9 — **không hồi quy luồng công khai**: submit công khai quét sạch vẫn dừng ở `READY_FOR_REVIEW` **chờ admin**, không tự chấp nhận; admin duyệt vẫn dựng và phát hành như trước; `GET /launcher/products` **không** thấy bản dùng thử; mua hàng vẫn tạo quyền `PUBLIC`/`ORDER`; đối soát doanh thu **không** thấy `PRIVATE_SHARE` (FR-057, SC-005, SC-009)
- [x] T088 Chạy `npm run test -- submission-review` — nhánh tự chấp nhận nằm ngay cạnh đường admin duyệt, sửa nhầm nhánh là bỏ mất bước duyệt của chợ mà không ai phát hiện cho tới khi một sản phẩm chưa duyệt lên chợ ([R5](./research.md))
- [x] T089 Chạy cổng chất lượng: `npm run lint`, `npm run test`, `npm run build`. Không dùng `--no-verify` (Nguyên tắc IV)
- [x] T090 Chạy lại [quickstart.md](./quickstart.md) Bước 5 trên bản `dist` (`npm run start:prod` + `npm run start:consumer:prod`) — `start:dev` dùng `tsx` không phát sinh siêu dữ liệu decorator nên **DTO không được xác thực**; nghiệm thu ở `start:dev` không chứng minh được gì về xác thực đầu vào ([R12](./research.md))
- [x] T091 🔴 Chạy `npm run seed:permissions` rồi **xoá cache role-permission** — thiếu bước xoá cache thì route mới trả `403` cho tất cả, kể cả admin. Trước khi seed trên môi trường có dữ liệu thật, chạy `SELECT path, method, scope FROM "Permission" WHERE path LIKE '%invitation%'` — permission trùng path là **cặp scope** (`NULL` = không giới hạn vs `OWN`), xoá nhầm là nâng quyền ([quickstart.md](./quickstart.md) Bước 12)
- [x] T092 Ghi báo cáo triển khai vào cuối `specs/017-private-beta-share/tasks.md` theo quy ước của repo: file đã sửa, hai migration và thứ tự áp, 8 permission mới, 9 route, lệnh kiểm thử và **kết quả thật** — không ghi "giả định pass"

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

---

## Kết quả Phase 4 — Mời và chấp nhận (2026-12-16)

**66/92 task.** Build, lint, test, drift — xanh. **Chưa commit.**

| Cổng | Kết quả |
|---|---|
| `npm run build` / `lint` | exit 0 |
| `npm test` | **510 passed**, 0 failed |
| `migrate diff` | `No difference detected` |

### E2E chạy thật — 10 ca qua HTTP

```text
1  email chưa đăng ký            → 422 InvitationReceiverNotFound
2  tự mời chính mình             → 422 InvitationSelfNotAllowed
3  hết hạn trước bắt đầu         → 422 InvitationPeriodInvalid
4  hợp lệ                        → 200, phản hồi KHÔNG chứa email
5  mời trùng                     → cùng id, vẫn 1 dòng Invitation
6  người nhận xem lời mời        → 1 mục, kèm tên người gửi + sản phẩm
7  NGƯỜI KHÁC chấp nhận          → 404 (không tiết lộ lời mời có thật)
8  người nhận chấp nhận          → 200, entitlement tạo ra
9  chấp nhận lần hai             → CÙNG entitlementId, vẫn 1 dòng
10 danh sách chờ sau khi nhận    → rỗng
```

Trạng thái sau khi chấp nhận:

```text
Entitlement  1 dòng | channel=PRIVATE | source=PRIVATE_SHARE | grantedById=NULL
             startsAt=2026-12-16  expiresAt=2027-01-16   ← đúng hai mốc publisher nhập
Invitation   status=ACCEPTED, acceptedAt có giá trị
Order 0 | WalletTransaction 0                            ← FR-040, không bản ghi thương mại
```

### Một quyết định thiết kế khác với contracts

**Giới hạn tần suất (T057)**: contracts §4 đòi chặn route này khỏi bị dùng làm máy dò tài
khoản. Repo không có throttler khung, và cache provider chỉ có `Set/Get`, không có `INCR` —
đếm bằng read-modify-write sẽ đua.

Cài đặt làm hai việc, việc thứ hai mới là cái đóng được lỗ hổng:

1. Giới hạn **20 lời mời mỗi publisher mỗi giờ**, đếm trên bảng `Invitation`.
2. **Đảo thứ tự kiểm**: xác minh quyền sở hữu sản phẩm **trước** khi tra email.

Việc (1) không chặn được dò email — lần tra hỏng không ghi dòng nào để đếm. Việc (2) mới là
thứ thu hẹp bề mặt: chỉ **chủ của chính sản phẩm đang chia sẻ** mới đi đủ xa để đọc bốn mã 422
phân biệt. Đã ghi lý do ngay tại chỗ trong `private-beta.constant.ts`.

### Ghi chú

- Thư mời gửi cả khi trả lại lời mời đang treo — publisher bấm lại là mong người nhận được
  nhắc. `idempotencyKey = private-beta-invite:<invitationId>` giữ mỗi lời mời một thư.
- Thư hỏng **không** làm hỏng yêu cầu: lời mời đã commit và hiện trong danh sách chờ.
  Log e2e: 0 lỗi gửi thư.
### Chạy lại Phase 4 từ đầu (2026-12-16)

Chạy lại toàn bộ trên nền sạch. **10/10 ca tái lập đúng y nguyên**, kèm **ca 6a** mà lượt trước
bỏ sót.

**Ca 6a — một người vừa mua vừa được mời, cùng sản phẩm:**

```text
PUBLIC  | ORDER         | grantedById=NULL | hết hạn vĩnh viễn
PRIVATE | PRIVATE_SHARE | grantedById=NULL | hết hạn 2027-01-16
tổng: 2 dòng          ← SC-007 ở tầng HTTP
Invitation vẫn ACCEPTED, ví người mua 100000 → 99000
```

Không dòng nào bị ghi đè, mỗi kênh giữ hạn riêng. Để dựng được ca này phải đưa sản phẩm từ
`DRAFT` sang `ACTIVE` và thêm một offer — việc đó không đụng gì tới con trỏ beta.

**Bẫy gặp lại khi chạy lại**: lượt mua đầu trả `403 Forbidden` trơn. Không phải thiếu quyền —
bảng `Permission` có đủ — mà là **cache role-permission trong Redis không TTL** giữ ảnh chụp từ
lần chạy trước, khi các dòng `OWN` đã bị xoá lúc dọn dẹp. `npm run seed:permissions` xoá cache
là mua được ngay. Đúng cái bẫy đã ghi trong ghi chép vận hành của repo; đáng nhớ vì thông báo
lỗi (`Forbidden` trơn, không mã) không chỉ về nguyên nhân.


---

## Kết quả Phase 5 — Cách ly kênh ở hai cửa (2026-12-16)

**73/92 task.** Build, lint, test, drift — xanh. **Chưa commit.**

| Cổng | Kết quả |
|---|---|
| `npm run build` / `lint` | exit 0 |
| `npm test` | **510 passed**, 0 failed (36 skipped — gồm 13 ca cần DB thật) |
| `migrate diff` | `No difference detected` |
| App boot từ `dist` | ✅ `Mapped {/api/v1/launcher/beta-products, GET}`, 0 lỗi DI |
| `GET /launcher/beta-products` không token | **401** — đã đăng ký và có canh, không phải 404 |

### Xung đột FR-049b ↔ schema — chủ repo chốt

FR-049b đòi publisher **chạy** được bản beta của mình **"không cần bất kỳ bản ghi quyền nào"**.
Nhưng `ExecutionLease.entitlementId` là khoá ngoại **NOT NULL** trỏ vào `Entitlement`, và nó còn
nằm trong **payload phiếu đã ký** (`signer.ts:164`) cùng **8 phép so khớp định danh** trên đường
công khai. "Chạy mà không có bản ghi quyền" **không biểu diễn được** nếu không sửa đường công
khai — đúng thứ plan cấm.

Chủ repo chốt: **thêm giá trị enum `OWNER_ACCESS`**. Dòng quyền của chính chủ sở hữu được tạo
**lúc dùng lần đầu**, `expiresAt = NULL`, idempotent nhờ khoá ba cột.

**Ghi rõ để không ai hiểu nhầm**: đây là **sai lệch so với chữ của FR-049b**. Hệ thống **có**
tạo bản ghi quyền cho chủ sở hữu; chỉ là publisher không phải làm gì để có nó.

Lý do chọn `OWNER_ACCESS` thay vì dùng lại `PRIVATE_SHARE` là **Phase 7**: thu hồi lọc theo
`grantSource`, nên quyền của chính chủ sở hữu nằm ngoài tầm với **bằng cấu trúc**, không phải
bằng việc nhớ loại trừ một user id.

### Kiểm đột biến — chứng minh test có răng

Viết test rồi báo "7/7 PASS" không chứng minh gì nếu test không phân biệt được đúng/sai. Đã
**cố tình phá từng cửa** rồi chạy lại:

| Đột biến | Ca gãy |
|---|---|
| Bỏ phép đối chiếu kênh (`channel: release.type` → `PUBLIC` cứng) | ca **2, 3, 7** |
| Cửa tải gói rơi về nhánh cũ (vô hiệu nhánh riêng tư) | ca **2, 3, 6** |
| `evaluateUsage` chặn mọi trạng thái khác `ACTIVE` | ca **8, 9** |

Ca **6** chỉ gãy ở đột biến thứ hai — đó đúng là lỗ hổng [R11](./research.md) mô tả: nhánh cũ
cho qua **mọi** caller có scope khác `null`, tức mọi publisher. Nếu không có ca này, một
publisher tải được gói beta của publisher khác mà không test nào kêu.

### T074 — 9 ca × 2 cửa = **18 phép kiểm**, nhiều hơn 12 task đòi

`src/routes/private-beta/test/channel-isolation.local.spec.ts`, chạy trên PostgreSQL thật
(bỏ qua nếu thiếu `PRIVATE_BETA_TEST_DATABASE_URL`, theo đúng lệ của
`execution-authorization.postgres.spec.ts`):

```text
1  quyền PUBLIC  × bản công khai          qua     qua
2  quyền PUBLIC  × bản dùng thử           chặn    chặn
3  quyền PRIVATE × bản dùng thử hiện hành qua     qua
4  quyền PRIVATE × bản dùng thử CŨ        chặn    chặn
5  quyền PRIVATE × bản công khai          chặn    chặn
6  publisher KHÁC × beta của người ta     chặn    chặn   ← ca dễ bỏ sót nhất
7  publisher CHỦ  × beta của chính mình   qua     qua    ← FR-049b, không cần quyền sẵn có
8  quyền PRIVATE × beta của SP nháp       qua     qua    ← FR-049
9  publisher CHỦ  × beta của SP nháp      qua     qua
                                          ↑tải    ↑chạy
```

**Ca 8 và 9 suýt không tồn tại.** Bảy ca đầu đều dựng trên sản phẩm `ACTIVE` — nhưng sản phẩm
chỉ có bản dùng thử **không bao giờ rời `DRAFT`** (FR-049), nên bảy ca đó kiểm đúng cái trạng
thái mà tính năng này không dùng tới. Cả hai cửa đi qua `evaluateUsage(productStatus)`; đã đọc
nguyên hàm để xác nhận nó **chỉ** chặn `SUSPENDED`, rồi thêm hẳn một sản phẩm `DRAFT` vào bộ
dựng. Kiểm đột biến `SUSPENDED` → `!== ACTIVE` làm gãy **đúng ca 8 và 9**, không ca nào khác —
nghĩa là trước đó không có ca nào phủ `DRAFT` ở hai cửa.

Ca 7 còn kiểm luôn hệ quả: sau khi chạy, đúng **1** dòng `Entitlement` với
`grantSource = OWNER_ACCESS`.

### T068–T070 — thư viện beta, probe trên DB thật

Truy vấn mới `listBetaForUser` **không chạm một ký tự** vào `listForCustomer`. 4/4 PASS:

```text
PASS  người được mời thấy đúng 1 mục, accessSource=INVITATION, entitlement có
PASS  chủ sở hữu thấy qua quan hệ sở hữu, entitlement = null
PASS  người lạ thấy danh sách rỗng
PASS  con trỏ beta rời đi thì mục biến mất
```

Sản phẩm trong probe để `status = DRAFT` có chủ đích — **FR-049**, sản phẩm chỉ có bản dùng
thử không bao giờ rời trạng thái đó. Thư viện công khai loại `DRAFT`; thư viện này thì không.

Mỗi kết quả còn được đẩy qua `LauncherBetaListOutput.parse()` — đúng việc `@ZodResponse` làm
lúc chạy thật, nên lệch hình dạng không thể lọt im lặng.

### Bốn thứ sửa được nhờ đọc lại tài liệu, không phải nhờ build

| # | Phát hiện | Hệ quả |
|---|---|---|
| 1 | **Chưa hề mở `contracts` mục 6.** Hình dạng đầu ra viết theo suy đoán. | Contract ghi `packageSize` là **số**; tôi viết `packageSizeBytes` là **chuỗi**. Build xanh, test xanh, và FE sẽ **âm thầm mất trường** — `marketplaceContract.js` là allowlist viết tay. Đã sửa khớp contract. |
| 2 | Cổng `hasActiveCustomer` lệch nhau giữa danh sách và cửa tải gói | **Không phải lỗi**: contract mục 6 đoạn cuối chốt rõ cửa tải gói đặt nhánh riêng tư **trước** nên không bao giờ chạm cổng đó. Hệ quả được chấp nhận: khách hàng bị vô hiệu **mất khỏi danh sách** nhưng **vẫn tải được**. Ghi ra đây vì nó không hiển nhiên. |
| 3 | Khoá JSON `minimumLauncherVersion` / `minimumRuntimeVersion` chưa từng được xác minh | `->>` trả NULL khi sai tên khoá, mà tôi lại `?? '0.0.0'` — đúng bằng giá trị Phase 3 hardcode. Sai tên khoá sẽ **không phân biệt được** với đúng tên. Đã đối chiếu `ReleaseRequestSnapshot`: phẳng ở gốc, tên đúng. |
| 4 | `findPackageReleaseContext` thay `findProductIdByPackageStaticId` trên **đường công khai** | Hàm mới `JOIN` thêm hai bảng; trả NULL ở chỗ hàm cũ trả productId sẽ lật gói công khai từ "phải kiểm quyền" sang "khỏi kiểm". Đã đo: cả hai khoá ngoại **NOT NULL**, **0 dòng mồ côi** ⇒ tương đương. |

### Hai thay đổi trên file dùng chung

Đều **chỉ thêm cột đọc ra**, không đổi điều kiện lọc nào:

- `product-lock.repo.ts` → `lockProduct` trả thêm `betaReleaseId` (Order và Entitlement cùng dùng)
- `product-release.repo.ts` → `lockForAuthorization` chọn thêm `type`

Một thay đổi **có** đổi thứ tự: `resourceEligibility` nay khoá `Product` **trước** cổng
`hasActiveCustomer`, vì phải biết ai là chủ sở hữu mới quyết được có áp cổng hay không. Hệ quả:
caller không phải khách hàng sẽ giữ khoá dòng `Product` một nhịp trước khi bị từ chối —
**tranh chấp, không phải sai đúng**.

### Còn nợ

- **Quyền OWN cho PUBLISHER**: seeder tự quét controller nhưng **chỉ sinh scope NULL**. Dòng
  `OWN` cho route mới đi theo quy trình riêng — đúng món nợ `feat/seed-permissions` còn treo.
- **Cửa cấp phiên chạy chưa đi qua HTTP** — cần khoá runtime ký thật. Đã chứng minh ở tầng
  service trên PostgreSQL thật (18 phép kiểm ở trên), chưa qua `POST /execution-authorization`.


---

## E2E HTTP đầy đủ cho Phase 5 (2026-12-16)

App **và** consumer chạy từ `dist`, Kafka thật, gọi qua HTTP thật từ đầu đến cuối.
**26/26 PASS.**

```text
đăng nhập 4 tài khoản                                     PASS
tạo project (201) → lưu draft (200) → build beta (202)    PASS
consumer phát hành 0.0.1-beta.1                           PASS
gửi lời mời (200) → người nhận chấp nhận (200)            PASS

THƯ VIỆN BETA
  người được mời   200, 1 mục, accessSource=INVITATION, entitlement có
                   packageSize=7865 (SỐ), minimumLauncherVersion có
  CHỦ SỞ HỮU       200, 1 mục, accessSource=OWNER, entitlement=null
  người lạ         200, 0 mục          ← rỗng, KHÔNG phải 403
  publisher KHÁC   200, 0 mục          ← FR-049c
thư viện CÔNG KHAI 200, 0 mục          ← bản beta không lọt sang

CỬA TẢI GÓI
  người được mời   200
  CHỦ SỞ HỮU       200                 ← FR-049b, không cần quyền sẵn có
  publisher KHÁC   403                 ← R11, cửa cũ sẽ cho qua
  người lạ         403

sản phẩm status=DRAFT, currentReleaseId=null, betaReleaseId có   ← FR-049
Order = 0                                                        ← FR-040

LƯỢT DỰNG THỨ HAI
  con trỏ beta → 0.0.1-beta.2                                    PASS
  người được mời thấy 0.0.1-beta.2 mà KHÔNG mời lại              ← FR-049a
  vẫn đúng 1 lời mời, không cấp lại quyền
  bản beta cũ: disabledAt có, packageStaticId=null               ← T048
  tải gói beta CŨ: 404
```

### Đọc đúng hai con số

**`minimumLauncherVersion = 0.0.0`** — đúng hằng số Phase 3 chốt, nên **lượt e2e này không
phân biệt được** "đọc đúng khoá JSON" với "khoá sai, rơi về mặc định `0.0.0`". Thứ phân biệt
được là probe thư viện: ở đó giá trị gieo vào là `1.2.0` và đọc ra đúng `1.2.0`.

**Gói beta cũ trả `404`, không phải `403`** — và đó là 404 vì **tệp đã bị thu hồi**
(T048 xoá mềm `Static`), **không phải** vì cửa từ chối. Sau thu dọn, `packageStaticId` về
`NULL` nên `findPackageReleaseContext` không tìm thấy bản phát hành nào, nhánh riêng tư không
chạy, và caller rơi xuống nhánh cũ vốn cho qua mọi scope khác `null`. Trường hợp cửa **thật sự
từ chối** là bản beta đã bị thay thế mà **chưa** kịp thu dọn — đó là ca 4 của
`channel-isolation.local.spec.ts`, trả `403` đúng nghĩa.

Nói cách khác: bản beta cũ không với tới được vì **hai** lớp độc lập, và e2e chạm lớp thứ hai
còn spec test chạm lớp thứ nhất.

### Nợ permission hiện nguyên hình đúng như dự đoán

Seeder chỉ sinh scope `NULL`, nên e2e phải **tự cấp 10 dòng permission scope `OWN`** cho
PUBLISHER và CUSTOMER rồi xoá sạch lúc kết thúc. Cố tình **không** cấp scope `NULL`: cấp vậy
là bật đường tắt admin trong cửa tải gói, và toàn bộ câu hỏi cách ly kênh sẽ không còn được
kiểm nữa — ca "publisher khác" sẽ PASS vì lý do sai.

Dọn dẹp sau khi chạy: 0 User, 0 Product, 0 Entitlement, 0 Invitation, 0 ProductRelease,
0 Permission scope OWN. Cache permission đã xoá.


---

## Kết quả Phase 6 — Thư báo kết quả dựng bản (2026-12-16)

**80/92 task.** Build, lint, test, drift — xanh. **Chưa commit.**

| Cổng | Kết quả |
|---|---|
| `npm run build` / `lint` | exit 0 |
| `npm test` | **524 passed** (+14), 0 failed |
| `migrate diff` | `No difference detected` |
| App + consumer boot từ `dist` | 0 lỗi DI |

### Sai lệch so với T079, có chủ đích

T079 ghi: gọi thư **"sẵn sàng"** từ `post-scan.service.ts`. Không làm được — lúc hậu-quét
**gói chưa dựng**. FR-053 nói gửi thư "khi bản dùng thử **phát hành thành công**", nên thư đó
thuộc về chỗ phát hành thật:

| Thư | Chỗ gọi |
|---|---|
| workflow sai | `post-scan.service.ts`, nhánh `FAILED_VALIDATION`/`FAILED_COMPILATION` |
| sẵn sàng | `product-release-build.service.ts`, khi outcome = `COMPLETED` |
| đóng gói hỏng | cùng chỗ, khi outcome = `INVALID` |

Hai chỗ gọi, không phải một. Cả hai chỉ **báo kết quả**; việc quyết định kênh và loại thư nằm
trong `PrivateBetaBuildNotifier` — nên chốt chặn FR-056 (bản công khai không sinh thư) chỉ tồn
tại ở **một** nơi.

### Một lỗi thật tìm được khi chạy e2e, không có task nào

**Ba phương thức gửi thư mới không kiểm `result.error`.** Resend báo từ chối **trong kết quả
trả về**, không phải bằng cách ném. `sendReportNotification` có sẵn trong repo kiểm đúng điều
này; tôi viết theo mẫu `sendPrivateBetaInvitation` — vốn **cũng thiếu**.

Hệ quả: một lượt gửi bị từ chối trông **y hệt** một lượt gửi thành công. Notifier có
`try/catch` nhưng không có gì để bắt. Lượt e2e đầu tiên phơi bày đúng chuyện này: log **trống
trơn** trong khi khoá API cố tình sai.

Đã thêm `sendOrThrow` và áp cho cả **bốn** phương thức, gồm cả thư mời của Phase 4 — cùng một
lỗ hổng, và để lại một chỗ gửi thư âm thầm hỏng thì tệ hơn.

### Ca "đóng gói hỏng" của quickstart KHÔNG tái hiện được theo cách quickstart ghi

Quickstart Bước 8 ghi cách tạo ca này là *"chặn kho lưu trữ tới khi hết lượt"*. Đọc hết thân
`build()` cho thấy **mọi** lỗi ném ra đều rơi vào `catch` và trả `BuildOutcome.RETRY`, không
bao giờ `INVALID`. Nên kho lưu trữ sập — dù hết lượt thử — **không** sinh thư nào.

Đây đúng **cùng một hạng giới hạn với FR-051**, chỉ ở một chặng sau: `ConsumedMessage` không
mang số lượt thử, nên không chặng nào biết lượt giao nào là lượt cuối.

`INVALID` thật sự xảy ra ở các điều kiện nghiệp vụ không cứu được: submission không tồn tại,
chưa `APPROVED`, chưa `PASSED`, thiếu `runtimeIr`, bản phát hành đã bị vô hiệu,
`NO_LONGER_ELIGIBLE`. Thư "đóng gói hỏng" phục vụ **những** ca đó — đúng chữ FR-052 ("thất bại
**không cứu được**"), nhưng **không** đúng cách tái hiện mà quickstart mô tả. Đã ghi lý do ngay
trong mã.

### Lỗi thứ hai, do chính test cuối cùng lộ ra

Wrapper `build()` gọi `await notifier.notifyReady(...)` trần. Notifier tự nuốt lỗi của nó, nên
trên thực tế không ném — nhưng wrapper **phụ thuộc** vào điều đó. Nếu ai sau này bỏ `try/catch`
trong notifier, một lượt dựng **đã xong** sẽ biến thành `RETRY` chỉ vì thư không gửi được.

Phát hiện khi viết ca `thư hỏng không làm hỏng lượt dựng`: ca này **khẳng định ngược lại** với
tên của chính nó (`rejects.toThrow()`). Đã thêm `.catch(() => {})` ở wrapper và sửa ca thành
`resolves.toBe('INVALID')`.

### T080 — vì sao KHÔNG có mẫu thư cho lỗi hạ tầng

Ghi tại chỗ trong `post-scan.service.ts`, nhánh `default`. Lý do đầy đủ: thư ở đây buộc phải
mang nghĩa "lượt quét đã bỏ cuộc", nhưng không gì tại điểm đó biết được điều ấy —
`ConsumedMessage` không mang số lượt thử và provider trao **cùng một đối tượng** cho mọi lượt
giao. Gửi mỗi lần `ERROR` nghĩa là publisher nhận một thư **mỗi lượt giao lại** cho một sự cố
thoáng qua.

### Kiểm chứng — ba tầng, mỗi tầng trả lời một câu hỏi khác

**Tầng 1 — `build-notification.spec.ts`, 10 ca.** Notifier làm gì khi được gọi. Đếm số lần gọi,
vì đó chính là thứ FR-054/FR-056 khẳng định.

**Tầng 2 — `build-notification.local.spec.ts`, 4 ca, PostgreSQL thật.** Giá trị `type` đến từ
**SQL thật**, không phải từ fake. Đây là nơi ca **"bản công khai không sinh thư nào"** được
khẳng định **dương tính** — thứ mà quét log e2e không làm được, vì thiếu một dòng log không
phải bằng chứng.

**Tầng 3 — `build-outcome-wiring.spec.ts`, 4 ca.** Hai nửa trên có **gặp nhau** không. Ca này
tồn tại vì e2e phủ được "ready" và "workflow sai" nhưng **chưa một lần** chạm "đóng gói hỏng".

**Kiểm đột biến** (phá rồi chạy lại):

| Đột biến | Ca gãy |
|---|---|
| Bỏ chốt chặn `type !== PRIVATE` | "không gửi thư nào cho bản công khai" (cả tầng 1 **và** tầng 2) |
| Để `details` lọt vào thư | "bỏ details và nodeId" (cả hai tầng) |

### E2E HTTP lượt một — 13/13 PASS

App + consumer từ `dist`, Kafka thật. Chạy với **khoá Resend giả** để notifier vẫn chạy và vẫn
ghi log, nhưng **không một lệnh gọi nào ra ngoài thật**.

```text
dựng workflow HỢP LỆ (202) → bản beta phát hành xong
  notifier "ready" chạy                              ← FR-053
  KHÔNG gửi thư "workflow sai"

dựng workflow SAI (202) → REJECTED / FAILED_VALIDATION
  notifier "workflow sai" chạy                       ← FR-050
  KHÔNG gửi thư "sẵn sàng"
  lượt hỏng không sinh ProductRelease

8c — dựng cũ nằm lại PENDING_SCAN/ERROR
  bấm Build lại được CHẤP NHẬN (202)                 ← FR-008c, 409 là hồi quy
```

Ca 8c dựng trạng thái `PENDING_SCAN/ERROR` **trực tiếp bằng SQL** thay vì chặn cơ sở dữ liệu
như quickstart ghi. Đó chính xác là trạng thái một lỗi hạ tầng hết lượt thử để lại, và tái hiện
được **đáng tin**, trong khi chặn DB giữa chừng thì không.

**Một cái bẫy của chính phép kiểm**: lượt chạy đầu báo FAIL cho `FR-053` dù notifier **có**
chạy. Notifier chạy **sau** khi `build()` trả về, nên dòng `ProductRelease` đã `PUBLISHED` một
nhịp trước khi dòng log tồn tại. Đã đổi sang chờ có điều kiện; phép khẳng định **phủ định** thì
vẫn đọc tức thì, và chỉ đặt sau khi ca dương tính tương ứng đã quan sát được.

### E2E lượt hai — đóng nốt ca "đóng gói hỏng" (10/10, chạy 3 lượt)

Món nợ ở trên **đã trả**. Chặn kho lưu trữ không tới được `INVALID`, nên lượt e2e này dựng điều
kiện đó một cách **tất định**:

```text
dựng bản beta → phát hành bình thường
  thư "sẵn sàng" đã gửi

vô hiệu hoá bản phát hành (DISABLED)        ← đường DUY NHẤT build() trả INVALID chứ không RETRY
phát LẠI thông điệp dựng bản qua Kafka      ← y hệt điều post-scan vẫn làm
  notifier "đóng gói hỏng" chạy             ← FR-052
  bản phát hành vẫn DISABLED, không bị dựng lại
```

Thông điệp được phát bằng `kafkajs` với **đúng phong bì** mà `post-scan.service.ts` dùng
(`id`, `type`, `occurredAt`, `payload`), nên đây là cùng một đường mã mà hệ thống tự đi, không
phải một lối tắt.

**Chạy 3 lượt liên tiếp, 10/10 cả ba.** Lượt đầu tiên hỏng ở bước "lượt dựng đầu phát hành" mà
**không sửa một dòng mã nào** rồi lại qua — nguyên nhân là consumer vẫn đang rebalance ngay sau
khi khởi động, tức bẫy của chính bộ kiểm, không phải hành vi sản phẩm. Ghi lại vì một lượt
PASS đơn lẻ sau một lượt FAIL không giải thích được thì không đáng tin.

### Còn nợ

- **Chưa gửi một thư thật nào.** Mọi phép kiểm chạy với khoá Resend giả hoặc fake, có chủ đích:
  gửi thư là hành động ra ngoài, và địa chỉ trong e2e đều là tên miền không tồn tại. Thứ đã
  chứng minh là **notifier chạy, đúng loại, đúng lượt dựng**; thứ chưa chứng minh là thư thật
  đến hộp thư thật.


---

## Kết quả Phase 7 — Huỷ lời mời và thu hồi quyền (2026-12-16)

**85/92 task.** Build, lint, test, drift — xanh. **Chưa commit.**

| Cổng | Kết quả |
|---|---|
| `npm run build` / `lint` | exit 0 |
| `npm test` | **524 passed**, 0 failed (52 skipped — gồm 25 ca cần DB thật) |
| `migrate diff` | `No difference detected` |
| E2E HTTP | **26/26 PASS**, chạy 2 lượt |

### Ba route mới

| Route | Chỗ đặt |
|---|---|
| `DELETE /invitations/:invitationId` | `invitation.controller.ts` — cạnh `accept`, không phải `private-beta.controller.ts` như T082 ghi: controller đó mount ở `projects`, route này ở `invitations` |
| `GET /products/:productId/private-entitlements` | `private-entitlement.controller.ts` (mới, mount ở `products`) |
| `DELETE /products/:productId/private-entitlements/:entitlementId` | cùng chỗ |

Permission đã seed: 3 dòng, scope `NULL`. Dòng `OWN` vẫn là món nợ `feat/seed-permissions`.

### T084 — ba điều kiện, không phải một

Mệnh đề `404` của route thu hồi mang **ba** điều kiện, và **không điều kiện nào gãy lúc biên
dịch** nếu biến mất:

```text
productId    thiếu → thu hồi được trên sản phẩm KHÔNG phải của mình
channel      thiếu → thu hồi được quyền ĐÃ MUA của khách hàng      ← T084 cảnh báo cái này
grantSource  thiếu → thu hồi chính quyền chủ sở hữu của mình, tự khoá mình ra
```

Điều kiện thứ ba **không có trong T084** — nó là hệ quả của quyết định `OWNER_ACCESS` ở Phase 5,
và chính là lý do quyết định đó được chọn: chủ sở hữu nằm ngoài tầm với **bằng cấu trúc**.

### Kiểm đột biến phát hiện test của chính tôi yếu

Lượt kiểm đột biến đầu tiên: **bỏ `channel = PRIVATE` không làm gãy test nào.** Chín ca vẫn xanh.

Lý do: `grantSource = PRIVATE_SHARE` đã loại mọi dòng mà một lượt mua sinh ra, nên hai điều
kiện **trùng phủ** với mọi dữ liệu ứng dụng có thể tạo ra hôm nay. Ca "KHÔNG thu hồi được quyền
đã mua" vẫn PASS — nhưng **vì lý do sai**.

Cách duy nhất để chốt chặn kênh thật sự chịu tải là đưa vào một dòng mang **hình dạng ứng dụng
không bao giờ viết** — `channel = PUBLIC` mà `grantSource = PRIVATE_SHARE` — rồi kiểm nó vẫn bị
từ chối. Đó đúng là việc của một chốt chặn: trạng thái không ai định tạo ra mới là thứ nó phải
bắt. Đã thêm 2 ca như vậy.

Kiểm lại từng điều kiện một, **mỗi điều kiện nay làm gãy đúng một ca riêng**:

| Bỏ điều kiện | Ca gãy |
|---|---|
| `channel = PRIVATE` | "chốt chặn KÊNH: dòng PUBLIC mang grantSource PRIVATE_SHARE vẫn bị từ chối" |
| `grantSource = PRIVATE_SHARE` | "KHÔNG thu hồi được quyền chủ sở hữu của chính mình" |
| `productId` | "đổi productId sang sản phẩm mình sở hữu cũng không với tới được" |

**Một bẫy của chính phép kiểm đột biến**: lượt đầu tôi thay chuỗi theo thụt lề 10 dấu cách,
trong khi câu lệnh thu hồi thụt 8 — nên chỉ câu lệnh *danh sách* bị đột biến, còn câu *thu hồi*
không hề bị đụng tới. Kết quả "1 ca gãy" trông như đã chứng minh xong. Phải nhắm từng hàm một
mới ra sự thật.

### T085 — khẳng định sẵn có, nhưng không tin suông

T085 nói FR-043 chạy sẵn, chỉ cần thêm ca kiểm. Đã thêm, và nó **chứng minh** thay vì nhắc lại.

**Nửa đầu — chặn phiên MỚI:**

```text
trước thu hồi: lockForAuthorization(PRIVATE) trả về quyền
sau  thu hồi: lockForAuthorization(PRIVATE) trả null      ← không viết thêm dòng mã nào
```

Và ở tầng HTTP:

```text
trước thu hồi: thư viện 1 mục, tải gói 200
sau  thu hồi: thư viện 0 mục, tải gói 403
```

**Nửa sau — KHÔNG ngắt phiên đang chạy.** Báo cáo lượt đầu nhận rằng nửa này đúng sẵn vì
"không có cơ chế ngắt nào tồn tại". Đó là một khẳng định **về mã nguồn**, và khẳng định thì
phải kiểm — nên đã thêm một ca dựng hẳn một dòng `ExecutionLease` đang còn hạn, thu hồi, rồi
đọc lại:

```text
phiếu vẫn còn, deletedAt NULL, expiresAt KHÔNG đổi    ← phiên đang chạy sống tiếp
lockForAuthorization vẫn trả null                      ← phiên mới vẫn bị chặn
```

Hai nửa của FR-043 trong cùng một ca. **Kiểm đột biến**: thêm một câu `UPDATE "ExecutionLease"
SET "deletedAt" = now()` vào đường thu hồi — đúng kiểu "dọn cho sạch" mà người sau dễ thêm —
làm gãy đúng ca này và không ca nào khác.

### E2E HTTP — 26/26, chạy 2 lượt

```text
HUỶ LỜI MỜI
  publisher KHÁC huỷ              404   ← không phải 403; 403 xác nhận lời mời có thật
  chủ sở hữu huỷ                  204
  huỷ lần hai                     204   ← bấm lại không phải lỗi
  người nhận chấp nhận bản đã huỷ 409
  danh sách chờ                   0 mục
  huỷ lời mời không tồn tại       404

THU HỒI QUYỀN
  huỷ lời mời ĐÃ chấp nhận        409   ← chỉ đường sang route thu hồi
  danh sách quyền dùng thử        1 mục, quyền ĐÃ MUA không xuất hiện
  publisher KHÁC xem danh sách    404
  thu hồi quyền ĐÃ MUA            404   ← FR-042, và dòng đó VẪN ACTIVE
  thu hồi thiếu reason            422
  thu hồi quyền dùng thử          204, REVOKED + revokedById + reason + auditHistory +1
  thu hồi lần hai                 409
  chủ sở hữu vẫn tải được         200
```

### Hai chỗ nói rõ để không hiểu nhầm

**Huỷ hai lần trả `204`, không phải `409`.** Contract chỉ quy định `409` cho lời mời **đã chấp
nhận**. Một lời mời đã huỷ thì đang ở đúng trạng thái người gọi muốn, nên trả lỗi là phạt một
cú bấm lại vô hại.

**Ca cuối "quyền chủ sở hữu không bị thu hồi lây" PASS một cách rỗng.** Dòng `OWNER_ACCESS` chỉ
được tạo ở **cửa cấp phiên chạy**, mà lượt e2e này chỉ chạm cửa tải gói — nên không có dòng nào
để kiểm. Phần có sức nặng là ca ngay trên nó: chủ sở hữu vẫn tải được `200` sau khi quyền của
người được mời đã bị thu hồi. Dòng `OWNER_ACCESS` thật thì được
`revoke-guard.local.spec.ts` kiểm trên DB thật.


---

## Kết quả Phase 8 — Nghiệm thu và không hồi quy (2026-12-16)

**91/92 task. Chưa commit.**

Task còn lại là **T049**, cố tình **không** làm: nó yêu cầu mở rộng `POST /submissions` nhận
`type: "PRIVATE"`, nhưng thân công khai đòi `productId` + `releaseRequest` + `reviewContext` +
header `Idempotency-Key`, còn thân riêng tư đòi `projectId` + `changelog`. Hợp nhất thành một
union sẽ bắt mỗi nhánh mang một nửa số trường vô nghĩa. Đã thay bằng route riêng
`POST /projects/:projectId/beta/build` và ghi vào bảng sai lệch của Phase 3. **Ô này để trống
có chủ đích, không phải bỏ sót.**

### T087 — e2e không hồi quy luồng công khai, **25/25 PASS, chạy 2 lượt**

Dựng trọn luồng công khai bên cạnh một luồng riêng tư, trên cùng một publisher, cùng app và
consumer chạy từ `dist`:

```text
tạo sản phẩm công khai (201) → nộp submission CÔNG KHAI (201) → quét PASSED
  FR-057: dừng ở READY_FOR_REVIEW — KHÔNG tự chấp nhận        ← hàng rào quan trọng nhất
  chưa dựng gì khi chưa có admin (0 release)
admin thấy nó trong hàng chờ (200) → admin duyệt (200)
  bản phát hành PUBLISHED, type=PUBLIC
  kênh công khai KHÔNG tự chuyển con trỏ: currentReleaseId=null
publisher đề bạt (200) → con trỏ trỏ đúng bản vừa duyệt, betaReleaseId VẪN NULL

bản dùng thử trên sản phẩm KHÁC cũng phát hành xong
  bản riêng tư TỰ chấp nhận (APPROVED)        ← hai nhánh cạnh nhau, không lẫn
  bản riêng tư KHÔNG lọt vào hàng chờ admin

mua hàng (200) → quyền PUBLIC/ORDER                          ← SC-005
thư viện công khai: 1 mục đã mua, KHÔNG có sản phẩm chỉ-có-beta
bút toán ví: 2 dòng
SC-009: 0 đơn hàng gắn với quyền riêng tư; sản phẩm chỉ-có-beta có 0 đơn hàng
```

**Một hành vi tôi suýt báo nhầm là lỗi.** Bản nháp đầu của phép kiểm khẳng định
`currentReleaseId` phải trỏ vào bản vừa duyệt ngay sau khi admin bấm duyệt. Nó không trỏ — và
**đó mới là đúng**: kênh công khai **không tự chuyển con trỏ**, một người thật đề bạt qua route
quản lý (`PUT /products/:id/releases/current`). Dòng bình luận ngay tại chỗ trong
`product-release-build.service.ts` nói rõ điều này; chỉ kênh riêng tư mới tự chuyển con trỏ.
Phép kiểm đã sửa thành **hai** khẳng định: trước khi đề bạt con trỏ `NULL`, sau khi đề bạt mới
trỏ — và `betaReleaseId` `NULL` ở cả hai thời điểm.

### T088 — lưới an toàn mà task giả định **không tồn tại**

`npx vitest run submission-review` → **No test files found**. Quét cả repo: **0 file spec nào
nhắc tới `SubmissionReview`** (38 file spec, không file nào).

Nghĩa là đường admin duyệt — đúng cái đường mà [R5](./research.md) cảnh báo nằm sát nhánh tự
chấp nhận, và là đường tôi **đã sửa** ở Phase 3 (khoá cả ba đường admin về `type = PUBLIC`) —
**không có một test đơn vị nào**. Toàn bộ trọng lượng dồn sang e2e của T087, và đó là lý do
lượt chạy đó kiểm cả "admin thấy bản công khai" lẫn "admin KHÔNG thấy bản riêng tư".

Không tự thêm test cho module ngoài phạm vi; ghi lại thành nợ.

### T089 — cổng chất lượng

| | |
|---|---|
| `npm run lint` | exit 0 — **0 error**, chỉ warning ở file không đụng tới |
| `npm run build` | exit 0 |
| `npm test` | **524 passed**, 0 failed, 52 skipped (các ca cần DB thật) |
| `migrate diff` | `No difference detected` |

Không dùng `--no-verify` ở bất kỳ bước nào.

### T090 — nghiệm thu trên `dist`, không phải `start:dev`

`start:prod` trong `package.json` **chính là** `node dist/main.js`, nên mọi lượt e2e của Phase
5–8 đều đã chạy đúng trên bản `dist`. Điều T090 thật sự đòi là chứng minh **siêu dữ liệu
decorator có được phát sinh**, vì `tsx` không phát sinh và DTO sẽ không được xác thực:

```text
POST /auth/login  {"account":"x","password":"y","khoaLa":1}
→ 422  Unrecognized key: "khoaLa"      ← .strict() có hiệu lực ⇒ metadata có phát sinh
       Too small: expected string to have >=6 characters
```

Và hai lần xác thực thật trên **route mới** đã quan sát được trong e2e:
`422 Error.OrderIdempotencyKeyRequired`, `422` khi thu hồi thiếu `reason`.

App + consumer boot từ `dist`: **0 lỗi DI**, 2 consumer Kafka lên.

### T091 — seed permission và cache

**Soi TRƯỚC khi seed** (bắt buộc, vì permission trùng path là **cặp scope**):

```text
9 dòng, TẤT CẢ scope = NULL. Không có dòng OWN nào ⇒ không có cặp nào để xoá nhầm.
```

Và seeder chỉ đọc/ghi `where: { scope: null }` (`create-permissions.ts:197, 267, 280`), nên
trên môi trường có dữ liệu thật các dòng `OWN` **nằm ngoài tầm với của nó**. Đây là điều cần
kiểm trước khi chạy trên prod, không phải điều để suy đoán.

Seed chạy xong, `Cleared role permission cache`, Redis còn 0 khoá `role_permissions:*`.

**Bẫy này đã cắn thật trong lúc làm Phase 8**: lượt e2e đầu trả `403 Forbidden` trơn ở route đề
bạt bản phát hành. Không phải thiếu quyền — bảng `Permission` có đủ — mà là cache Redis **không
TTL** giữ ảnh chụp từ lượt chạy trước, khi các dòng `OWN` đã bị xoá lúc dọn dẹp. Phải xoá cache
**trong bước dựng nền**, không phải sau.

---

## T092 — BÁO CÁO TRIỂN KHAI

### Hai lệnh deploy và **thứ tự bắt buộc**

```text
1. npx prisma migrate deploy      ← ba migration, theo đúng thứ tự tên
2. thay container app / consumer / cron
3. npm run seed:permissions       ← PHẢI chạy, và nó tự xoá cache role-permission
```

### Ba migration, không phải hai

| Thứ tự | Tên | Nội dung | Vì sao tách |
|---|---|---|---|
| 1 | `20261216090000_private_beta_enum_value` | `ADD VALUE 'PRIVATE_SHARE'` | PostgreSQL từ chối dùng giá trị enum vừa thêm **trong cùng giao dịch**, mà Prisma bọc mỗi migration trong một giao dịch |
| 2 | `20261216100000_private_beta` | cột, chỉ mục, bảng `Invitation`, đổi khoá duy nhất `Entitlement` | viết **idempotent** (`IF NOT EXISTS`, `DO $$ … EXCEPTION`) sau khi lần áp đầu hỏng giữa chừng |
| 3 | `20261216110000_owner_access_enum_value` | `ADD VALUE 'OWNER_ACCESS'` | cùng lý do với (1); thêm ở Phase 5 theo quyết định của chủ repo |

Plan ghi "hai migration" — **sai, có ba**. Cái thứ ba sinh ra từ xung đột FR-049b ↔ schema phát
hiện ở Phase 5.

### Rủi ro deploy CHƯA xử lý

Migration (2) đổi khoá duy nhất `Entitlement` từ 2 cột sang 3. Giữa lúc migration chạy xong và
lúc container app mới lên, **app cũ vẫn đang chạy** với mệnh đề `ON CONFLICT` hai cột ⇒ **mọi
lượt mua hàng trả lỗi**. Cửa sổ này do thứ tự deploy bắt buộc tạo ra và **không** khử được bằng
cách xếp lại câu lệnh.

Khử thật sự cần deploy hai nhịp: nhịp 1 thêm khoá ba cột **nhưng giữ cả khoá hai cột** rồi lên
app mới; nhịp 2 mới bỏ khoá hai cột. **Chưa làm — cần chủ repo quyết.**

### 9 permission mới (không phải 8 như T092 ghi)

```text
POST   /api/v1/projects/:projectId/beta/build
GET    /api/v1/projects/:projectId/beta
POST   /api/v1/products/:productId/invitations
GET    /api/v1/invitations/me
POST   /api/v1/invitations/:invitationId/accept
DELETE /api/v1/invitations/:invitationId
GET    /api/v1/products/:productId/private-entitlements
DELETE /api/v1/products/:productId/private-entitlements/:entitlementId
GET    /api/v1/launcher/beta-products
```

Bảng route trong contracts đánh số 8 dòng rồi tả route thư viện beta ở một mục riêng; cộng lại
là **9**. Seeder sinh cả 9 ở scope `NULL`. **Dòng `OWN` cho PUBLISHER/CUSTOMER chưa có** — đi
theo quy trình riêng của repo (`feat/seed-permissions`). **Thiếu bước đó thì cả 9 route trả 403
cho người dùng thật.** Mọi lượt e2e đều phải cấp tay rồi xoá.

### File đã sửa (26) và thêm mới (11)

```text
SỬA
  prisma/schema.prisma
  src/entities/entitlement.model.ts
  src/shared/constants/entitlement.constant.ts
  src/shared/services/email.service.tsx
  src/shared/repositories/product-lock.repo.ts          (+betaReleaseId)
  src/shared/repositories/product-release.repo.ts       (+type, con trỏ beta, thu hồi gói)
  src/shared/repositories/static.repo.ts                (+findPackageReleaseContext)
  src/routes/entitlement/entitlement.repo.ts            (4 chỗ SQL thô + ensureOwnerAccess)
  src/routes/entitlement/entitlement.service.ts
  src/routes/execution-authorization/execution-authorization.service.ts
  src/routes/launcher/{repo,service,controller,model,dto}.ts
  src/routes/static/static.controller.ts                (nhánh gói riêng tư ĐỨNG TRƯỚC)
  src/routes/product-release/services/product-release-build.service.ts
  src/routes/product-release/product-release.module.ts
  src/routes/private-beta/{service,repo,model,dto,constant,module,post-scan}.ts
  src/routes/submission/submission.repo.ts, scan/submission-scanner.service.ts
  src/routes/submission-review/submission-review.repo.ts
  src/consumer/handlers/submission-scan.handler.ts

THÊM
  src/shared/constants/release-channel.constant.ts
  src/routes/private-beta/{controller,error,invitation.controller,invitation.service}.ts
  src/routes/private-beta/{build-notification,private-entitlement.controller}.ts
  src/shared/notification-templates/private-beta-{invitation,invalid,build-failed,ready}.email.tsx
  prisma/migrations/2026121609/10/11*
```

### Lệnh kiểm thử và KẾT QUẢ THẬT

| Lệnh | Kết quả |
|---|---|
| `npm run build` | exit 0 |
| `npm run lint` | exit 0, 0 error |
| `npm test` | **524 passed**, 0 failed, 52 skipped |
| `npx prisma migrate diff …` | `No difference detected` |
| `npm run seed:permissions` | 9 permission, cache đã xoá |

**Các bộ cần DB thật** (chạy với `PRIVATE_BETA_TEST_DATABASE_URL`):

| Bộ | Kết quả |
|---|---|
| `channel-isolation.local.spec.ts` | **9 ca × 2 cửa = 18 phép kiểm**, PASS |
| `revoke-guard.local.spec.ts` | **12/12** |
| `build-notification.local.spec.ts` | **4/4** |
| `beta-library.probe.spec.ts` | **4/4** |

**E2E HTTP** (app + consumer từ `dist`, Kafka thật):

| Lượt | Kết quả |
|---|---|
| Phase 1–2 mua hàng + 3 đường ghi quyền | PASS, đơn `PAID`, ví 100000→99000 |
| Phase 3 dựng bản riêng tư + T052/T053 | PASS, 7/7 chốt chặn con trỏ |
| Phase 4 mời và chấp nhận | **10/10**, chạy 2 lượt |
| Phase 5 thư viện + hai cửa | **26/26** |
| Phase 6 thư báo kết quả | **13/13** |
| Phase 6b thư "đóng gói hỏng" | **10/10**, chạy 3 lượt |
| Phase 7 huỷ và thu hồi | **26/26**, chạy 2 lượt |
| Phase 8 không hồi quy công khai | **25/25**, chạy 2 lượt |

Không có dòng nào ở trên là "giả định pass". Mỗi con số là một lượt chạy thật trên DB local,
và dữ liệu kiểm thử đã dọn sạch sau mỗi lượt.

### Những gì CHƯA chứng minh

1. **Chưa gửi một thư thật nào.** Mọi lượt chạy với khoá Resend giả hoặc fake — gửi thư là
   hành động ra ngoài và địa chỉ trong e2e đều là tên miền không tồn tại.
2. **Cửa cấp phiên chạy chưa đi qua HTTP** — cần khoá runtime ký thật. Đã chứng minh ở tầng
   service trên PostgreSQL thật (18 phép kiểm).
3. **Thư "đóng gói hỏng" chỉ chạm được qua một điều kiện `INVALID` nghiệp vụ**, không phải
   bằng cách chặn kho lưu trữ như quickstart mô tả — vì mọi lỗi ném ra đều trả `RETRY`.
4. **`submission-review` không có test đơn vị nào** (T088).
5. **Rủi ro cửa sổ `ON CONFLICT` lúc deploy** — cần chủ repo quyết deploy một nhịp hay hai.


---

## Nghiệm thu LIỀN MẠCH — một lượt, một bộ dữ liệu, bản mã cuối (2026-12-16)

**53/53 PASS, chạy 3 lượt liên tiếp.**

### Vì sao cần lượt này

Tám lượt e2e trước đó, mỗi lượt một phase, mỗi lượt **tự dựng nền rồi tự dọn**. Không lượt nào
đi liền từ đầu đến cuối. Nặng hơn: e2e của **Phase 3 và Phase 4 chạy trên bản mã cũ hơn** —
trước khi Phase 6 sửa `email.service` (đụng **cả thư mời của Phase 4**) và Phase 5/7 sửa hai
cửa. Chúng được phủ lại *gián tiếp* bởi các lượt sau, nhưng "gián tiếp" không phải "đã chạy".

Lượt này kể cả câu chuyện trong **một** lượt, trên **một** bộ dữ liệu, với app và consumer chạy
từ `dist` của bản mã cuối cùng.

### Chín chặng

```text
1  dựng bản dùng thử v1 → phát hành, thư "sẵn sàng", sản phẩm vẫn DRAFT/slug NULL
2  mời: email lạ 422 · tự mời 422 · publisher khác 404 · hợp lệ 200 (không lộ email) · trùng → cùng id
3  chấp nhận: người khác 404 · đúng người 200 PRIVATE · lần hai cùng entitlementId
   thư viện 1 mục INVITATION · tải gói: mời 200, publisher khác 403, người lạ 403, CHỦ SỞ HỮU 200
4  dựng v2 → người được mời TỰ thấy v2, vẫn 1 lời mời, gói cũ bị thu hồi, tải bản mới 200
5  dựng hỏng → REJECTED/FAILED_VALIDATION, thư "workflow sai", KHÔNG thư "sẵn sàng", 0 release
6  huỷ lời mời: publisher khác 404 · chủ sở hữu 204 · người đó chấp nhận 409 · thư viện rỗng
7  LUỒNG CÔNG KHAI song song: dừng READY_FOR_REVIEW · admin thấy bản công khai, KHÔNG thấy
   bản riêng tư nào · duyệt 200 · type=PUBLIC · đề bạt 200 · mua 200 → PUBLIC/ORDER ·
   thư viện công khai có sản phẩm đã mua, KHÔNG có sản phẩm chỉ-có-beta ·
   người mua KHÔNG thấy gì trong thư viện beta
8  thu hồi: quyền ĐÃ MUA → 404 và VẪN ACTIVE · quyền dùng thử → 204 ·
   thư viện rỗng · tải gói 403 · CHỦ SỞ HỮU vẫn 200
9  trạng thái cuối: PUBLIC/ORDER/ACTIVE + PRIVATE/PRIVATE_SHARE/REVOKED ·
   sản phẩm beta vẫn DRAFT, currentReleaseId NULL, betaReleaseId = v2 ·
   sản phẩm chợ currentReleaseId trỏ đúng, betaReleaseId NULL · 0 đơn hàng cho sản phẩm beta
```

Chặng 7 là điểm mà hai kênh **đứng cạnh nhau trong cùng một lượt chạy**, cùng một publisher,
cùng một admin — thứ mà tám lượt tách rời trước đó không dựng được. Dòng "admin KHÔNG thấy bản
nào riêng tư" kiểm **cả ba** submission riêng tư (v1, v2, lượt hỏng) trong cùng một truy vấn
hàng chờ.

Sau mỗi lượt: 0 User lạ, 0 Product, 0 Submission, 0 Entitlement, 0 Invitation, 0 Order,
0 Static `.a2m`, 0 permission `OWN`.

### Những gì lượt này VẪN không chạm

Không đổi so với danh sách ở T092, và lượt liền mạch không thu hẹp được cái nào:

1. **Chưa gửi một thư thật nào** — khoá Resend giả, có chủ đích.
2. **Cửa cấp phiên chạy chưa qua HTTP** — cần khoá runtime ký thật; đã chứng minh ở tầng
   service (18 phép kiểm trên PostgreSQL thật).
3. **Thư "đóng gói hỏng"** không nằm trong lượt này — nó cần một điều kiện `INVALID` nghiệp vụ
   dựng riêng; đã chạy riêng 10/10, ba lượt.


---

## Rà soát cuối — những gì còn mở (2026-12-16)

### Một lỗi tìm được khi rà, đã sửa

`GET /products/:productId/private-entitlements` gọi `lockProductById`, tức lấy khoá dòng
`FOR UPDATE` trên `Product` **chỉ để đọc tên chủ sở hữu**. Một route chỉ đọc giữ khoá ghi sẽ
chặn một lượt dựng hoặc một lượt phát hành đang chạy, suốt thời gian liệt kê. Đã tách
`findProductOwner` (không khoá) và dùng nó ở đường đọc; đường thu hồi giữ nguyên
`lockProductById` vì ở đó khoá là cần thiết.

Không bắt được lúc biên dịch, không bắt được bằng test — chỉ lộ ra khi đọc lại mã.

### Cần chủ repo quyết (chặn deploy)

| # | Vấn đề | Vì sao không tự quyết được |
|---|---|---|
| 1 | **Cửa sổ `ON CONFLICT` lúc deploy.** Migration đổi khoá duy nhất `Entitlement` 2→3 cột. Giữa lúc migrate xong và lúc container mới lên, app cũ dùng `ON CONFLICT` 2 cột ⇒ **mọi lượt mua hàng trả lỗi**. | Khử được bằng deploy **hai nhịp** (nhịp 1 giữ cả hai khoá + lên app mới; nhịp 2 bỏ khoá cũ). Đó là quyết định vận hành, và nó đổi cả quy trình deploy. |
| 2 | **Quyền `OWN` cho PUBLISHER/CUSTOMER chưa có.** Seeder chỉ sinh scope `NULL`. **Thiếu nó thì cả 9 route trả `403` cho người dùng thật** — tính năng không dùng được. | Đi theo quy trình riêng của repo (`feat/seed-permissions`), không phải nhánh này. Mọi lượt e2e đều phải cấp tay rồi xoá. |

### Nên cân nhắc, không chặn

| # | Vấn đề | Ghi chú |
|---|---|---|
| 3 | **Không có chỉ mục trên `Product."betaReleaseId"`.** Truy vấn thư viện beta `JOIN ProductRelease ON pr.id = p."betaReleaseId"`, nên nó quét `Product` mỗi lần gọi. Một chỉ mục bộ phận `WHERE "betaReleaseId" IS NOT NULL` sẽ rất nhỏ vì ít sản phẩm có bản beta. | **Chưa đo được**: bảng `Product` local đang có **0 dòng**, nên `EXPLAIN` không nói lên điều gì. Đây là nhận định về cấu trúc, không phải kết quả đo. Thêm chỉ mục cần migration thứ tư, tức đổi quy trình deploy vừa ghi. |
| 4 | **Phiên bản tối thiểu của launcher/runtime cố định `0.0.0`.** Quyết định ở Phase 3 vì không có khoá `SystemSetting` nào tương ứng. **Rủi ro đã biết**: khai báo tương thích rộng hơn sự thật — người dùng client cũ sẽ hỏng lúc chạy thay vì được báo cập nhật. | Đảo được bất cứ lúc nào: thêm khoá `SystemSetting` + đọc thay hằng số. |
| 5 | **`submission-review` không có một test đơn vị nào** (0/38 file spec nhắc tới nó). Đường admin duyệt — đúng chỗ tôi đã sửa ở Phase 3 — chỉ được e2e che. | Ngoài phạm vi tính năng này; ghi lại thành nợ. |

### Ba thứ chưa chứng minh (không đổi)

1. **Chưa gửi một thư thật nào** — khoá Resend giả, có chủ đích.
2. **Cửa cấp phiên chạy chưa qua HTTP** — cần khoá runtime ký thật; đã chứng minh ở tầng
   service, 18 phép kiểm trên PostgreSQL thật.
3. **Thư "đóng gói hỏng"** chỉ chạm được qua điều kiện `INVALID` nghiệp vụ, không phải bằng
   cách chặn kho lưu trữ như quickstart mô tả — vì mọi lỗi ném ra đều trả `RETRY`.

### Sai lệch so với spec, đã chốt, ghi để không ai "sửa lại"

| Spec nói | Thực tế | Ai chốt |
|---|---|---|
| FR-049b: chủ sở hữu chạy được **"không cần bất kỳ bản ghi quyền nào"** | Có tạo dòng `OWNER_ACCESS` lúc dùng lần đầu — `ExecutionLease.entitlementId` là khoá ngoại NOT NULL | Chủ repo, Phase 5 |
| FR-006: `reviewContext` **rỗng** | Điền chuỗi giữ chỗ — schema bắt buộc `min(1)` trên hai trường | Phase 3 |
| T049: mở rộng `POST /submissions` nhận `type` | Route riêng `POST /projects/:id/beta/build` | Phase 3 |
| T079: thư "sẵn sàng" gửi từ post-scan | Gửi từ chỗ phát hành — lúc hậu-quét gói chưa dựng | Phase 6 |
| T082: huỷ lời mời đặt ở `private-beta.controller.ts` | Đặt ở `invitation.controller.ts` — controller kia mount ở `projects` | Phase 7 |

### Trạng thái

**91/92 task** (T049 cố tình bỏ). Build 0 lỗi · lint 0 error · `npm test` **524 passed** ·
`migrate diff` không lệch · DB local sạch. **Toàn bộ còn trong working tree, chưa commit.**


---

## Code review toàn nhánh — 15 phát hiện, đã sửa 14 (2026-12-16)

Chạy `/code-review staging high` trên cả nhánh (commit `2b5661a` + working tree). Tôi tự xác
minh từng phát hiện trước khi sửa; **không cái nào là báo động giả** ngoài hai chỗ nêu ở cuối.

### Vì sao review bắt được thứ 8 lượt e2e không bắt

E2E đi **đường hợp lệ**. Mọi lượt chạy đều gửi thân đúng, chấp nhận lời mời còn hạn, không
bao giờ mời lại sau khi thu hồi. Review đọc **những gì KHÔNG được kiểm** — đó là một loại câu
hỏi khác, và nó tìm ra một route không có xác thực đầu vào nào cùng một lỗ hổng tải gói.

### Đã sửa

| # | Lỗi | Bản vá |
|---|---|---|
| 🔴 2 | `POST /projects/:id/beta/build` **không có xác thực đầu vào**: `Omit<DTO,'projectId'>` là mapped type, không phải class, nên `emitDecoratorMetadata` ghi `Object` và pipe thôi nhận ra DTO | Khai `CreatePrivateBuildBody` thành schema thật + DTO riêng |
| 🔴 1 | Mời lại sau khi đã thu hồi → `INSERT` đụng khoá duy nhất → **500, lời mời kẹt PENDING vĩnh viễn** | `revivePrivateGrant`: `UPDATE` trả `ACTIVE` và xoá **cả ba** trường thu hồi cùng lúc (`Entitlement_revoke_fields_check` là biconditional) |
| 🔴 6 | Thu hồi gói beta cũ: commit `packageStaticId=NULL` **trước**, xoá file sau. Hỏng giữa chừng ⇒ static còn sống mà không bản phát hành nào trỏ tới ⇒ cửa coi là "không phải gói" và **cho qua** | Đảo thứ tự: xoá file trước, gỡ con trỏ sau. Hỏng giữa chừng để lại gói **vẫn được canh**, chỉ 404 |
| 🔴 7 | Hai đường "bắt P2002 rồi đọc lại" nằm **trong** transaction đã abort ⇒ 25P02 ⇒ 500 | Lời mời: đưa phục hồi ra **ngoài** transaction. Sản phẩm: `upsert` — không ném nên giao dịch sống |
| 🟠 3 | `findUsage` không so `startsAt` ⇒ lời mời bắt đầu tuần sau **tải gói được hôm nay**, trong khi thư viện vẫn ẩn | Thêm `notStarted` + lý do từ chối `NOT_STARTED` |
| 🟠 8 | `commitAccept` không kiểm `expiresAt` ⇒ chấp nhận lời mời hết hạn, tạo quyền chết, trả `200`, đốt ô PENDING | `InvitationExpiredException` |
| 🟠 4 | Bỏ qua `hasActiveCustomer` cho chủ sở hữu chạy **trước khi đọc `release`** ⇒ áp cả kênh PUBLIC, và mất luôn kiểm `User ACTIVE` | Dời xuống sau khi biết kênh; thêm `isActiveUser` cho nhánh chủ sở hữu |
| 🟠 9 | `isRunning` nhận `(APPROVED, PASSED)` — trạng thái **kết thúc** ⇒ Studio quay vòng vĩnh viễn; hỏng đóng gói không hiện ở đâu | Đọc thêm `ProductRelease.status`; tách trường `buildFailure` riêng (nhồi vào `lastFailure` sẽ vỡ enum Zod) |
| 🟡 10 | `getState`: không sở hữu → 404, không tồn tại → 200 ⇒ **dò được quyền sở hữu** | Cả hai nhánh trả 404 |
| 🟡 11 | `approveAndDispatch` bỏ qua kết quả `UPDATE` có điều kiện ⇒ submission bị xoá mềm vẫn được dựng | Đọc lại; chỉ đi tiếp khi thật sự `APPROVED` |
| 🟡 12 | `GET /projects/:id/beta` khoá `FOR UPDATE` | `findProductByProject` không khoá |
| 🟡 13 | Join 3 bảng chạy trước đường tắt admin/publisher trên **mọi** lượt tải tệp | Hỏi câu rẻ (một bảng) trước; chỉ gói riêng tư mới join tiếp |
| 🟡 14 | `isUniqueViolation` chép lại helper dùng chung; `findProductIdByPackageStaticId` chết; `PaginationQuerySchema` thừa; `sendReportNotification` tự viết lại `sendOrThrow` | Gỡ hết |
| — | `GET /products/:id/private-entitlements` khoá `FOR UPDATE` (tự tìm khi rà, không có trong review) | `findProductOwner` không khoá |

### Hai chỗ reviewer SAI

1. **"Mọi lượt tải ảnh phải trả giá cho join"** — route ảnh là `@IsPublic` và **không gọi**
   `assertPackageFileAccess`. Chỉ route tải **tệp** đi qua đó. Vẫn sửa, nhưng mức độ nhẹ hơn
   nhiều so với mô tả.
2. **"Diff không thêm permission nào"** — sai về cơ chế: seeder tự quét controller và đã sinh
   đủ **9 dòng scope `NULL`**. Phần `OWN` thì đúng là thiếu, đã ghi là nợ từ trước.

### Một chỗ CỐ TÌNH không sửa

**#5 — cửa tải gói không kiểm `hasActiveCustomer`.** Contract mục 6 đã chốt rõ nhánh riêng tư
đặt trước nên không bao giờ chạm cổng đó. Reviewer chỉ ra một góc contract **chưa xét**: người
dùng **bị khoá tài khoản** vẫn tải được. Đây là đảo một quyết định đã chốt, không phải sửa lỗi
— để chủ repo quyết.

### Một lỗi của chính bản vá, chỉ test chạm DB thật mới bắt

`revivePrivateGrant` thiếu ép kiểu trong `jsonb_build_object` → `42P18 could not determine data
type of parameter $5`. Build xanh, TypeScript xanh. Lộ ra ở lần chạy đầu của
`review-fixes.local.spec.ts`.

### Nghiệm thu sau khi sửa

| | |
|---|---|
| `review-fixes.local.spec.ts` | **6/6**, một ca cho mỗi lỗi; kiểm đột biến từng bản vá (#1, #3, #7, #8) làm gãy **đúng ca tương ứng** |
| `revoke-guard.local.spec.ts` | **12/12** |
| Xác thực đầu vào qua HTTP | khoá lạ `422` (nêu đúng tên khoá) · sai kiểu `422` · `0` không hợp lệ `422` · thiếu `changelog` được điền mặc định |
| `getState` với project không tồn tại | `404`, giống hệt "không phải của bạn" |
| **E2E liền mạch** | **47/47 PASS**, chạy 2 lượt — gồm ca mới cho #1, #2, #6, #9 |
| `npm run build` / `lint` | exit 0, 0 error |
| `npm test` | **524 passed**, 58 skipped |
| `migrate diff` | `No difference detected` |

### Một thay đổi hành vi cần biết

Thân `POST /projects/:id/beta/build` nay là `.strict()` thật. Trước đây **mọi** khoá thừa đều
lọt lặng lẽ; giờ trả `422`. Chính script e2e của tôi gửi `projectId` thừa trong thân và bị
chặn ngay — đó là bằng chứng bản vá chạy. **Contract mục 2 đã được sửa lại**: nó vẫn đang mô
tả thiết kế cũ (`POST /submissions` + trường `type`) vốn đã bị thay ở Phase 3.


---

## Nghiệm thu lại SAU khi sửa review (2026-12-16)

Lượt đầu tôi chỉ chạy lại e2e liền mạch và 2 spec, rồi báo xong. **Thiếu**: bản vá #3 và #4
sửa đúng `evaluateUsage`, cửa tải gói và nhánh chủ sở hữu — tức chính thứ
`channel-isolation.local.spec.ts` kiểm, mà spec đó không nằm trong `npm test` (bị gác sau biến
môi trường). Đã chạy lại **tất cả**:

| Bộ | Ca |
|---|---|
| `channel-isolation.local` | **10** |
| `revoke-guard.local` | **12** |
| `post-scan` | **12** |
| `build-notification` | **10** |
| `review-fixes.local` | **6** |
| `build-notification.local` / `beta-library.probe` / `build-outcome-wiring` | 4 + 4 + 4 |
| **Tổng cần DB thật** | **62 ca** |
| `npm test` | **526 passed**, 59 skipped |
| **E2E liền mạch** | **47/47**, chạy 2 lượt |

### Hai nhánh MỚI do bản vá tạo ra, ban đầu không ca nào chạm

- **#11** — `UPDATE` có điều kiện không khớp *và* cũng không phải đã-APPROVED. Thêm 2 ca.
- **#4** — chủ sở hữu **không** được miễn cổng khách hàng ở kênh công khai. Thêm 1 ca.

### Ca #4 đầu tiên của tôi là ca RỖNG

Kiểm đột biến lộ ra: đảo `ownerPath = isOwner && PRIVATE` thành `ownerPath = isOwner` mà ca
vẫn PASS. Lý do: publisherA không có quyền `PUBLIC` nào, nên bị chặn ở **bước tra quyền** chứ
không phải ở cổng — ca đúng vì lý do sai.

Sửa bằng cách **cấp cho publisherA một quyền `PUBLIC/ORDER`**. Họ mang vai PUBLISHER, không
bao giờ là CUSTOMER, nên lúc đó chỉ còn cổng mới chặn được. Đảo lại: ca gãy đúng như phải thế.

Đây là lần thứ hai trong tính năng này một ca "PASS vì lý do sai" chỉ lộ ra nhờ kiểm đột
biến — lần đầu là chốt chặn kênh ở Phase 7.


---

## Sửa lỗi deploy (2026-12-16)

### Cửa sổ `ON CONFLICT` — đo lại thì rộng hơn báo cáo trước

Báo cáo T092 ghi cửa sổ là "giữa lúc migrate xong và lúc container app mới lên". Đọc
`deploy/vps-deploy.sh` cho thấy giữa hai mốc đó còn **hai bước nữa**:

```text
compose run --rm migrate      ← schema đổi, app CŨ vẫn phục vụ
compose up -d kafka           ← hỏng thì THOÁT, app cũ vẫn chạy
compose run --rm kafka-init   ← hỏng thì THOÁT, app cũ vẫn chạy
compose up -d                 ← app mới mới lên ở đây
```

Hai bước giữa **thoát khi hỏng và cố ý để app cũ tiếp tục phục vụ**. Với mọi migration khác
đó là tính an toàn; với migration này nó biến một sự cố thoáng qua thành **gián đoạn mua hàng
vô thời hạn**, và Kafka trượt healthcheck đã từng xảy ra trên VPS này.

Tái hiện được lỗi, không phải suy đoán:

```text
ON CONFLICT ("customerId","productId")          → ERROR 42P10
ON CONFLICT ("customerId","productId",channel)  → được chấp nhận
```

### Cách sửa ĐÃ THỬ rồi BỎ

Thêm migration cầu nối tạo lại khoá 2 cột để cả hai phiên bản app cùng chạy được. **Đóng
được cửa sổ** — đã đo, cả hai câu lệnh đều qua. Nhưng khoá 2 cột **chặn chính SC-007**: một
người không thể giữ đồng thời quyền đã mua và quyền dùng thử trên cùng sản phẩm.
`revoke-guard.local.spec.ts` gãy 2 ca ngay. Đã gỡ bỏ hoàn toàn, schema trở lại không lệch.

Ghi lại vì nó trông rất hợp lý trên giấy.

### Cách sửa ĐÃ ÁP — đổi thứ tự deploy, không đụng schema

Đưa Kafka lên **trước** migrate:

```text
compose up -d kafka           ← hỏng ở đây: schema CÒN NGUYÊN, không mất gì
compose run --rm kafka-init   ← hỏng ở đây: schema CÒN NGUYÊN
compose run --rm migrate      ← schema đổi
compose up -d                 ← app mới lên ngay sau đó
```

Hai bước hay hỏng nhất nay xảy ra khi schema còn là cái mà app cũ được dựng cho, nên "để app
cũ tiếp tục phục vụ" trở lại đúng nghĩa an toàn. Cửa sổ còn lại chỉ là `migrate` → `up -d`,
tính bằng giây, và không có nhánh nào thoát sớm trong khoảng đó.

Không đổi schema, không đụng SC-007, không cần deploy hai nhịp. `bash -n` xanh.

### Quyền `OWN` — `specs/017-private-beta-share/contracts/own-permissions.sql`

Viết theo đúng mẫu `prisma/seeds/0020_publisher_own_permissions.sql` của nhánh
`feat/seed-permissions` để nhánh đó hấp thụ nguyên vẹn. Chỉ insert row `Permission` scope
`OWN`, **không** gán cho role — admin tự gán qua `PUT /api/v1/roles/:roleId/permissions`.

Đã chạy thật: **9 dòng**, chạy lại thêm **0** (idempotent). Và nó cảnh báo đúng chỗ còn thiếu:

```text
WARNING: Thieu OWN cho GET /api/v1/statics/files/:staticId — tai goi beta se 403
```

Đó là món nợ `feat/seed-permissions` có sẵn, không phải thứ tính năng này sinh ra — nhưng
thiếu nó thì **cửa tải gói beta trả 403**, nên seed phải nói ra thay vì im lặng.

### Thứ tự deploy sau khi sửa

```text
1. merge feat/seed-permissions (hoac them 0020 + own-permissions.sql)
2. deploy nhanh nay          — thu tu moi, cua so tinh bang giay
3. npm run seed:permissions  — 9 row scope NULL + xoa cache
4. chay own-permissions.sql  — 9 row scope OWN
5. admin gan OWN cho PUBLISHER/CUSTOMER qua PUT /roles/:id/permissions
6. npm run seed:clear-cache  — cache Redis khong co TTL
```

Bước 5 không bỏ được: seed chỉ tạo row, việc gán cho role là thao tác của admin.

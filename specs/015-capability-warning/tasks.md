---

description: "Task list for 015-capability-warning"
---

# Tasks: Cảnh báo quyền nhạy cảm trên trang chi tiết sản phẩm

**Input**: Design documents from `/specs/015-capability-warning/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/)

**Tests**: Có. Spec và quickstart đều yêu cầu, nên test nằm trong từng user story chứ không dồn cuối.

**Organization**: Nhóm theo user story để mỗi story kiểm được độc lập.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: chạy song song được (khác file, không phụ thuộc task chưa xong)
- **[Story]**: US1 / US2 / US3 theo spec.md

## Path Conventions

Web service đơn khối. Mã nguồn ở `src/routes/product/`, không chạm module nào khác.

> **Trước khi bắt đầu**: nhánh `feat/capability-warning` **chưa tồn tại**. Chủ repo commit hoặc
> stash phần wallet-split trước, rồi cắt nhánh từ `staging` — xem mục Ghi chú về nhánh của plan.

---

## Phase 1: Setup

**Purpose**: Dựng môi trường và chứng minh nền SQL đúng **trước khi** sửa dòng code nào

- [x] T001 Dựng container và xác nhận đích của database: chạy `npm run compose-up`, rồi kiểm `grep -E '^DATABASE_URL=' .env` **phải** trỏ `localhost`. `.env` có cả `POSTGRES_HOST=db.a2matex.com` (Cloud SQL production) và tên database hai bên **trùng nhau** (`a2matex_dev`), nên nhìn log không phân biệt được — phải nhìn host.
- [x] T002 Chạy `specs/015-capability-warning/contracts/shape-check.sql` trên DB local. Đạt khi: câu thứ nhất ra **7 dòng**, câu thứ hai ra **1 dòng** `ghost` với `unknown_raw` rỗng và `unknown_coalesced = t`, **0 lỗi**. Thấy `ERROR: cannot extract elements from an object` là môi trường sai, dừng lại.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Dữ liệu nghiệm thu và hợp đồng kiểu dữ liệu — mọi user story đều cần

**⚠️ CRITICAL**: Không story nào kiểm được trước khi phase này xong. DB local hiện có **0 `ProductRelease` / 0 `Submission` / 0 `WorkflowRevision`**, nên bỏ qua T003–T004 là mọi test đều xanh mà không chứng minh gì.

- [x] T003 [P] Viết `specs/015-capability-warning/fixtures.local.sql` dựng 4 ca theo thứ tự `Project → WorkflowRevision → Submission → ProductRelease → UPDATE Product → ProductOffer`. **Dựng sản phẩm mới**, không đụng 4 sản phẩm của spec 014 (`Alpha Remover`, `Beta Upscaler`, `Gamma Captioner`, `Delta Unsold`). Dùng lại nhà phát hành `pub012`. Bốn ca: **A** `["android.device.control","android.legacy.ghost"]`, **B** `["android.screen.capture","android.device.control"]`, **C** `{"requiredCapabilities":[]}`, **D** `runtimeIr` để `NULL`.
- [x] T004 Nạp `fixtures.local.sql` và chứng minh cả 4 sản phẩm **ra được sàn**: `GET /api/v1/marketplace/products?limit=50` phải thấy đủ 4. Mỗi sản phẩm cần đồng thời `status = ACTIVE`, có `currentReleaseId`, và có offer `SUBSCRIPTION` với `priceAmount > 0` và `durationDays > 0` — thiếu một thứ là sản phẩm lặng lẽ không ra sàn và các bước sau trả 404 trông như lỗi code. (phụ thuộc T003)
- [x] T005 [P] Thêm `PublicProductCapabilityOutput` vào `src/routes/product/marketplace-product.model.ts` với đúng 4 trường: `code: string`, `name: string`, `description: string | null`, `isSensitive: boolean`. Rồi mở rộng `PublicProductDetailOutput` thêm `requiredCapabilities: PublicProductCapabilityOutput[]` (**luôn là mảng, không bao giờ `null`**) và `requiredCapabilitiesUnknown: boolean` (**luôn có mặt**). Không đụng `PublicProductSummaryOutput`.
- [x] T006 Tạo `src/routes/product/test/marketplace-product.model.spec.ts` với `vi.mock('../../../shared/constants/system.constant.ts', ...)` ở đầu file. **Bắt buộc**: `marketplace-product.model.ts` import `DEFAULT_LIMIT` → `system.constant` → `config.js` → `process.exit(1)` khi thiếu `.env`; không mock là **chết cả file test** trên CI chứ không phải trượt một case. Lấy mẫu `vi.mock` từ `src/routes/admin-analytics/test/admin-analytics.service.spec.ts`. (phụ thuộc T005)

**Checkpoint**: dữ liệu 4 ca đã lên sàn, kiểu dữ liệu đã khai báo, file test chạy được trên CI.

---

## Phase 3: User Story 1 — Người mua thấy sản phẩm xin quyền gì (Priority: P1) 🎯 MVP

**Goal**: Trang chi tiết trả danh sách quyền đã tra tên/mô tả/cờ nhạy cảm, đúng bản phát hành hiện tại.

**Independent Test**: Mở chi tiết sản phẩm ca **A** và ca **B**, đối chiếu danh sách quyền với mảng trong bản dựng của đúng bản phát hành đó.

- [x] T007 [US1] Thêm cột `requiredCapabilities` vào `DETAIL_COLUMNS` trong `src/routes/product/marketplace-product.repo.ts`, dưới dạng **cột con tương quan** tra `WorkflowRevision` theo `s."workflowRevisionId"` — **không** thêm join vào `eligibleProductSource`, vì hàm đó dùng chung cho cả câu đếm và trang danh sách (FR-007). Bắt buộc có: `CASE WHEN jsonb_typeof(...) = 'array' ... ELSE '[]'::jsonb END` bọc đối số `jsonb_array_elements_text` (không có là **500**, xem R1), `LEFT JOIN "Capability" c ON c.code = rc.code AND c."deletedAt" IS NULL`, và `ORDER BY rc.code` bên trong `jsonb_agg` (FR-004).
- [x] T008 [US1] Fail-closed cho mã không tra được, trong cùng cột ở `src/routes/product/marketplace-product.repo.ts`: `'name', COALESCE(c.name, rc.code)`, `'description', c.description` (để `null`), `'isSensitive', COALESCE(c."isSensitive", true)`. Dùng `INNER JOIN` thay `LEFT JOIN` sẽ **đánh rơi** mã lạ — đúng hành vi fail-open mà FR-005 cấm. (phụ thuộc T007)
- [x] T009 [US1] Thêm `requiredCapabilities` vào kiểu `PublicProductDetailRow` và ánh xạ trong hàm `getPublicDetail` của `src/routes/product/marketplace-product.repo.ts`. **Đặt trong `getPublicDetail`, tuyệt đối không trong `toSummaryOutput`** — hàm đó phục vụ cả từng thẻ của trang danh sách, đặt nhầm là rò trường mới sang danh sách dù SQL đã đúng. (phụ thuộc T008)
- [x] T010 [P] [US1] Trong `src/routes/product/test/marketplace-product.model.spec.ts`: test schema chấp nhận một mục hydrate đủ, và một mục mã lạ có `description: null` với `isSensitive: true`. (phụ thuộc T006)
- [x] T011 [US1] Nghiệm thu HTTP ca **A** và **B** trên bản `dist`: `npm run build && node dist/main.js`, rồi `curl` hai sản phẩm. Đạt khi ca A có `android.legacy.ghost` **còn trong danh sách** với `isSensitive: true`, và ca B sắp lại theo `code` tăng dần. Phải chạy trên `dist` — `start:dev` qua tsx **không emit decorator metadata** nên DTO không được validate, phản hồi sai hình dạng vẫn lọt. (phụ thuộc T009, T004)

**Checkpoint**: US1 chạy độc lập. Đây là MVP — người mua đã thấy được quyền trước khi trả tiền.

---

## Phase 4: User Story 2 — Sản phẩm không đụng quyền nhạy cảm không bị cảnh báo oan (Priority: P2)

**Goal**: Bản phát hành không cần quyền nào trả mảng rỗng hợp lệ, không cảnh báo, không lỗi.

**Independent Test**: Mở chi tiết sản phẩm ca **C**, nhận `[]` và cờ `false`, mã trạng thái 200.

- [x] T012 [US2] Bọc toàn bộ `jsonb_agg` bằng `COALESCE(..., '[]'::jsonb)` trong `src/routes/product/marketplace-product.repo.ts`. `jsonb_agg` trên không dòng nào trả **`NULL`, không phải `[]`** (R2) — không bọc là ca "không cần quyền nào" trả `null` vào chỗ Zod đòi mảng, tức **500 đúng ở ca đáng ra vô hại nhất**. Giá trị mặc định thuộc về SQL, không phải TypeScript. (phụ thuộc T009)
- [x] T013 [P] [US2] Trong `src/routes/product/test/marketplace-product.model.spec.ts`: test schema chấp nhận `requiredCapabilities: []` và **từ chối** `null`. (phụ thuộc T006)
- [x] T014 [US2] Nghiệm thu HTTP ca **C** trên bản `dist/main.js`, theo Bước 4 của [quickstart.md](./quickstart.md). Đạt khi trả 200 với `requiredCapabilities: []` và `requiredCapabilitiesUnknown: false`. (phụ thuộc T012, T004)

**Checkpoint**: US1 và US2 đều chạy độc lập.

---

## Phase 5: User Story 3 — Dữ liệu quyền không đọc được thì vẫn cảnh báo (Priority: P3)

**Goal**: Bản phát hành thiếu dữ liệu quyền bật cờ riêng, trang vẫn cảnh báo.

**Independent Test**: Mở chi tiết sản phẩm ca **D**, nhận `[]` kèm cờ **`true`** — phân biệt được với ca C vốn cũng trả `[]`.

- [x] T015 [US3] Thêm cột `requiredCapabilitiesUnknown` vào `DETAIL_COLUMNS` trong `src/routes/product/marketplace-product.repo.ts`: `COALESCE((SELECT jsonb_typeof(wr."runtimeIr"->'requiredCapabilities') IS DISTINCT FROM 'array' FROM "WorkflowRevision" wr WHERE wr.id = s."workflowRevisionId"), true)`. Hai chi tiết đều bắt buộc: `IS DISTINCT FROM` chứ không phải `<>` (với `NULL` thì `<>` trả `NULL` → fail-open), và `COALESCE(..., true)` ngoài cùng (subquery không tìm thấy dòng trả `NULL` chứ không phải `false` — xem ca `ghost` ở R3).
- [x] T016 [US3] Thêm `requiredCapabilitiesUnknown` vào `PublicProductDetailRow` và ánh xạ trong `getPublicDetail` của `src/routes/product/marketplace-product.repo.ts` — lại một lần nữa **không** đặt trong `toSummaryOutput`. (phụ thuộc T015)
- [x] T017 [P] [US3] Trong `src/routes/product/test/marketplace-product.model.spec.ts`: test schema bắt buộc `requiredCapabilitiesUnknown` là `boolean`, **từ chối** `null` và `undefined`. (phụ thuộc T006)
- [x] T018 [US3] Nghiệm thu HTTP ca **C** và ca **D** **cùng một lượt** trên bản `dist/main.js`, theo Bước 4 của [quickstart.md](./quickstart.md). Hai ca trả cùng mảng rỗng và chỉ khác nhau ở cờ; kiểm riêng từng ca thì một lỗi gộp hai trạng thái vẫn lọt qua. Đạt khi C cho cờ `false`, D cho cờ `true`. (phụ thuộc T016, T004)

**Checkpoint**: cả ba story chạy độc lập, ba trạng thái phân biệt được.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T019 [P] Chứng minh trang danh sách không đổi (FR-007): `curl 'http://localhost:9999/api/v1/marketplace/products?limit=50'` và kiểm **không** phần tử nào có khoá chứa `apabilit`.
- [x] T020 [P] Chứng minh không có thay đổi lược đồ (FR-011): `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --config prisma7.config.ts` phải báo không khác biệt.
- [x] T021 Kiểm Swagger còn sống: mở `http://localhost:9999/api/v1/docs`. Một DTO sai làm **sập cả cụm docs** chứ không chỉ một route, và nó hỏng im lặng — trang 404 chứ không có log lỗi rõ ràng.
- [x] T022 Cổng chất lượng (Nguyên tắc IV) trên toàn repo: `npm run lint && npm test && npm run build` chạy từ gốc dự án (`package.json`), cả ba phải xanh. Không dùng `--no-verify`.
- [x] T023 Chạy hết bảng nghiệm thu 9 mục ở [quickstart.md](./quickstart.md), báo số liệu thật (mục nào đạt, mục nào trượt), không báo "đã verify" chung chung.
- [x] T024 [P] Gửi [contracts/marketplace-product-detail.md](./contracts/marketplace-product-detail.md) cho phía frontend trước khi họ code. Nhấn đúng một điểm: **mảng rỗng không đủ kết luận sản phẩm vô hại** — phải xét `requiredCapabilitiesUnknown`. Đây là chỗ dễ implement sai nhất của contract.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: không phụ thuộc gì, bắt đầu ngay
- **Foundational (Phase 2)**: sau Setup — **chặn toàn bộ** user story
- **User Stories (Phase 3–5)**: sau Foundational. Trên giấy chạy song song được, nhưng cả ba cùng sửa `marketplace-product.repo.ts` nên thực tế nên đi tuần tự P1 → P2 → P3
- **Polish (Phase 6)**: sau khi các story cần thiết đã xong

### User Story Dependencies

- **US1 (P1)**: sau Foundational. Không phụ thuộc story nào khác.
- **US2 (P2)**: sau Foundational. Về code thì T012 sửa đúng cột mà T007–T009 tạo ra, nên nên làm sau US1; về kiểm thử thì độc lập.
- **US3 (P3)**: sau Foundational. Cột riêng, độc lập về code; nhưng T018 kiểm chung với ca C của US2 nên nghiệm thu đầy đủ cần US2 xong.

### Parallel Opportunities

- T003 và T005 khác file hoàn toàn → song song được
- T010, T013, T017 đều ở file test, mỗi cái thuộc một story → viết song song được sau khi T006 xong
- T019, T020, T024 độc lập nhau → song song
- **Không song song được**: T007, T008, T009, T012, T015, T016 — tất cả cùng sửa `marketplace-product.repo.ts`

## Parallel Example: Phase 2

```
T003 (fixtures.local.sql)  ─┐
                            ├─ song song, khác file
T005 (marketplace-product.model.ts) ─┘

rồi: T004 (phụ thuộc T003), T006 (phụ thuộc T005)
```

## Implementation Strategy

**MVP = Phase 1 + 2 + 3 (T001–T011).** Dừng ở đây đã giao được giá trị chính: người mua thấy quyền trước khi trả tiền. Trên dữ liệu production hiện tại, **8/8 sản phẩm công khai đều rơi vào US1** — mọi sản phẩm đều có ít nhất một quyền nhạy cảm.

US2 và US3 **không** phải tính năng thêm, mà là hai ca lỗi của chính US1: bỏ T012 thì sản phẩm không cần quyền nào trả 500; bỏ T015 thì bản phát hành dữ liệu hỏng hiển thị như sản phẩm vô hại. Giao MVP ra production mà thiếu hai phase này là giao kèm hai lỗi đã biết trước.

**Tổng: 24 task** — Setup 2, Foundational 4, US1 5, US2 3, US3 4, Polish 6.


---

## Kết quả nghiệm thu (2026-12-10, nhánh `feat/capability-warning`)

Chạy trên DB local (`localhost:5432/a2matex_dev`) và bản `dist`, cổng 9999.

| # | Kiểm | Kết quả |
|---|---|---|
| 1 | Ngữ nghĩa SQL, 8 ca (`shape-check.sql`) | ✅ 7 + 1 dòng, 0 lỗi |
| 1b | Dòng revision không tồn tại | ✅ `unknown_coalesced = t`, không phải NULL |
| 2 | Ca A — quyền + mã lạ | ✅ `android.legacy.ghost` **còn trong danh sách**, `description: null`, `isSensitive: true` |
| 3 | Ca B — nhiều quyền | ✅ nhập vào thứ tự ngược, trả ra sắp theo `code` |
| 4 | Ca C — không quyền | ✅ `[]` + cờ `false`, HTTP 200 |
| 5 | Ca D — không đọc được | ✅ `[]` + cờ **`true`** |
| 6 | Danh sách không đổi (FR-007) | ✅ 8 khoá, không khoá nào chứa `apabilit` |
| 7 | Không migration (FR-011) | ✅ `git status -- prisma/` trống |
| 8 | Lint | ✅ exit 0, 0 cảnh báo ở file đã sửa |
| 9 | Test | ✅ 386 passed, 23 skipped, **0 failed** (31 file) |
| 10 | Build | ✅ `tsc --project tsconfig.build.json` sạch |
| 11 | Swagger | ✅ `/api/v1/docs` HTTP 200 |

### Bằng chứng cho hai task dễ bị coi là thừa

Trước khi áp T012, chạy chính cột của US1 trên dữ liệu fixture thật:

```
015 C - khong quyen     | <<NULL>>
015 D - khong doc duoc  | <<NULL>>
```

`NULL` vào chỗ Zod đòi mảng = 500. Hai ca này **thật sự hỏng** nếu bỏ T012/T015, không phải lo xa.

Và mock `config.ts` ở T006 đã được chứng minh là chịu lực: giấu `.env` đi rồi chạy lại, test vẫn
xanh (`.env` đã khôi phục, `diff` identical).

### Ghi chú

- **Cổng thật là 9999** (`PORT` trong `.env`), không phải 3000 — đã sửa lại trong quickstart và tasks.
- DB local đang thiếu 1 migration có sẵn từ trước (`20261126155128_add_execution_authorization`),
  nên `prisma migrate diff` báo khác biệt. **Không liên quan tính năng này** (không file nào trong
  `prisma/` bị đụng) và không ảnh hưởng vùng dữ liệu đang kiểm.
- 5 lỗi `tsc --noEmit` còn lại nằm ở `submission-scanner.service.spec.ts`,
  `editor-graph.validator.spec.ts`, `app.e2e-spec.ts` — có sẵn trên `staging`, không thuộc
  `tsconfig.build.json` nên `npm run build` vẫn sạch.
- **T024 chưa làm**: gửi contract cho frontend là việc của chủ repo.


---

## E2E (bổ sung sau khi chủ repo yêu cầu, 2026-12-10)

File: `test/capability-warning.e2e-spec.ts` — theo đúng mẫu e2e của spec 014: **chạy tay, không
chạy CI**, và bắt buộc DB riêng.

```bash
DATABASE_URL="postgresql://.../a2matex_e2e?schema=public" \
  npx vitest run --config ./vitest.config.e2e.ts test/capability-warning.e2e-spec.ts
```

Hai chốt chặn trong `beforeAll`: dừng ngay nếu `current_database()` không chứa `e2e`, và dừng nếu
bảng `Capability` rỗng (chưa `seed:node-catalog` thì mọi quyền hoá thành "mã lạ" và test xanh giả).

**Kết quả: 7/7 passed.**

| # | Ca | Kiểm |
|---|---|---|
| 1 | Quyền tra đủ | tên, mô tả, `isSensitive` lấy từ danh mục |
| 2 | Mã lạ | còn trong danh sách, `description: null`, `isSensitive: true` |
| 3 | Thứ tự | nhập ngược, trả ra sắp theo `code` |
| 4 | Không quyền | `[]` + cờ `false`, HTTP 200 |
| 5 | Không đọc được | `[]` + cờ **`true`** |
| 6 | Runtime IR hỏng kiểu | cờ `true`, **không 500** |
| 7 | Trang danh sách | không có hai trường mới |

### Mutation test — chứng minh bộ test cắn được

Gỡ `COALESCE(..., '[]'::jsonb)` khỏi repo rồi chạy lại:

```
× sản phẩm không cần quyền nào trả mảng rỗng, không lỗi và không cảnh báo
× bản phát hành không đọc được quyền thì bật cờ, không im lặng thành vô hại
× Runtime IR hỏng kiểu cũng bật cờ thay vì làm sập trang
Tests  3 failed | 4 passed (7)
```

Đúng 3 ca đáng ra phải đỏ thì đỏ. Code đã khôi phục (`diff` identical) và chạy lại **7/7 xanh**.


---

## Frontend (2026-12-11, repo `a2matex-marketplace-fe`, nhánh `main`)

T024 khép lại bằng cách tự implement luôn phía hiển thị, không chỉ gửi contract.

**Bẫy lớn nhất, không đoán ra được từ phía backend**: `src/features/marketplace/model/
marketplaceContract.js` là **parser allowlist viết tay** — nó dựng object mới từ danh sách
trường cố định, nên mọi trường backend thêm vào đều bị **âm thầm vứt bỏ**. Không sửa file này
thì cảnh báo không bao giờ hiện, mà cũng **không báo lỗi gì**. Đây là thứ cần nhớ cho mọi lần
thêm trường API về sau.

### Hai quyết định chủ repo chốt 2026-12-11

| Quyết định | Chốt |
|---|---|
| Vị trí cảnh báo | Mục riêng "Permissions this product needs", ngay dưới "Release requirements" ở cột chính |
| Backend chưa trả hai trường | **Không hiện gì** — khác hẳn cờ `unknown: true` (vẫn cảnh báo) |

Lý do cho quyết định thứ hai: FE deploy khi push `main`, BE deploy khi merge `staging`, nên có
một khoảng FE live trước BE. Nếu coi "thiếu trường" là "không xác định được" thì **100% sản phẩm
cảnh báo sai** trong khoảng đó — dạy người dùng bỏ qua đúng cảnh báo ta vừa dựng. Parser phân
biệt ba trạng thái: `null` (chưa báo) / `[]` (không cần quyền) / `[...]` (có quyền).

### File đã sửa

| File | Việc |
|---|---|
| `model/marketplaceContract.js` | `parseCapability` + `parseCapabilitySection`, gắn vào detail (không gắn vào summary) |
| `model/marketplaceContract.test.js` | **mới** — 8 test |
| `pages/product-detail/ProductDetailPage.jsx` | local component `PermissionsSection` |
| `pages/product-detail/ProductDetailPage.module.css` | style + media query mobile |

Parser quyền **cố ý không ném lỗi** khi dữ liệu lạ, trái idiom của file: ném là cả trang thành
"Unable to load product", tức người mua mất luôn phần cảnh báo — tệ hơn hẳn một mục thiếu chữ.

### Nghiệm thu, chạy thật trên trình duyệt

BE `dist` cổng 9999 + FE dev cổng 3000, dữ liệu 4 fixture spec 015.

| Ca | Kết quả |
|---|---|
| A — quyền + mã lạ | dòng cảnh báo amber + 2 dòng, `android.legacy.ghost` hiện tên = code, tag SENSITIVE |
| B — nhiều quyền | 2 dòng, sắp theo `code` |
| C — không quyền | "This product does not request any device access.", **không** cảnh báo |
| D — không đọc được | "We could not determine what this product will access", không có danh sách |
| **BE cũ (chặn response, xoá 2 trường)** | mục biến mất hoàn toàn, phần còn lại của trang nguyên vẹn |
| Trang danh sách | không có mục Permissions, không rò tag SENSITIVE |

0 console error ở mọi ca. Mobile 390px: không tràn ngang, tag SENSITIVE xuống dòng riêng.

**Cổng chất lượng**: `npm test` 18/18 (10 có sẵn + 8 mới), `npm run build` ✓,
`npm run lint` 20 vấn đề — **đã đối chiếu: y hệt trên `main` sạch**, không vấn đề nào của tính
năng này.

### Còn mở

- **Thứ tự merge**: nên merge BE vào `staging` TRƯỚC khi FE lên `main`. Không bắt buộc (FE đã
  chịu được ca thiếu trường), nhưng merge BE trước thì cảnh báo có hiệu lực ngay.
- Cả hai repo **chưa commit**.

### Chỉnh sau khi chủ repo xem (2026-12-11)

Dải cảnh báo ban đầu là **thẻ có viền** (`padding: 14px 15px` + viền 1px, lấy từ
`PurchaseConfirmationDialog`), trong khi các dòng quyền là **dòng phẳng** (`padding: 14px 2px`,
lấy từ `requirementGrid`). Mỗi nửa khớp một mẫu có sẵn, nhưng ghép lại thì nội dung so le
**14px** — và vì cùng một icon tam giác lặp lại ở hai vị trí x khác nhau nên rất dễ thấy.

Chủ repo chọn **làm phẳng dải cảnh báo**: bỏ viền + nền, đưa về `padding: 14px 2px`, icon 15px,
gap 10px — giống hệt dòng quyền. Đo lại: cả ba icon ở x=82, cả ba chữ ở x=107.

Nhấn mạnh chuyển từ khung sang **màu chữ** (`strong` đổi từ `#e7f0f4` sang amber `#f3b853`),
vì bỏ khung mà giữ chữ trắng là mất luôn lý do tồn tại của dòng cảnh báo.

Phương án đã **loại**: thụt hai dòng quyền vào 15px cho khớp thẻ — làm vậy thì chúng lệch với
mục `Release requirements` ngay phía trên (đang ở x=82), đổi một chỗ so le lấy một chỗ so le
khác giữa hai mục kề nhau.

### Canh icon theo chiều dọc (2026-12-11, lần chỉnh thứ hai)

Sau khi làm phẳng, chủ repo chỉ ra icon chưa ngang hàng với chữ. Đo ra thì lệch **−4.5px** ở
**cả dòng cảnh báo lẫn các hàng quyền**, giống hệt nhau — nên sửa riêng dòng cảnh báo sẽ tạo ra
một chỗ lệch mới giữa nó và hai hàng dưới.

Nguyên nhân: wrapper `<div>` thừa hưởng `line-height: 26.1px` / `font-size: 18px` của trang,
trong khi `strong` chỉ 13px. Chữ bị canh giữa trong dòng cao 26px, còn icon nằm sát mép trên
của hộp flex/grid → icon cao hơn tâm chữ 4.5px.

Cách sửa, không dùng magic number: cho icon **hộp cao 19px** (glyph vẫn 15px —
`preserveAspectRatio` mặc định canh giữa theo chiều dọc) và cho `strong` `display: block` +
`line-height: 19px`. Hai hộp cùng cao 19px, cùng bắt đầu ở mép trên nội dung ⇒ tâm trùng nhau.
Đo lại: lệch = **0** ở cả hai; `width: 15px` giữ nguyên nên hàng ngang không đổi (icon x=82,
chữ x=107).

Khi chữ xuống 2 dòng (mobile 390px) icon canh theo **dòng đầu**, không phải giữa cả khối —
đã kiểm: tâm icon 361.8 = tâm dòng đầu 361.8.

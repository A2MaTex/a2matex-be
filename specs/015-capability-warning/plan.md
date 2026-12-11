# Implementation Plan: Cảnh báo quyền nhạy cảm trên trang chi tiết sản phẩm

**Branch**: `feat/capability-warning` (**chưa tạo** — xem Ghi chú về nhánh) | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/015-capability-warning/spec.md`

## Summary

Thêm hai trường vào phản hồi của **một** endpoint công khai: danh sách quyền mà bản phát hành
hiện tại cần (đã tra tên/mô tả/cờ nhạy cảm từ danh mục), và một cờ báo "không đọc được dữ liệu
quyền". Dữ liệu đã nằm sẵn trong cơ sở dữ liệu; việc duy nhất phải làm là nối thêm một mắt xích
và chiếu ra.

**Không migration, không route mới, không permission mới, 2 file nguồn.** Phần khó không nằm ở
lượng code mà ở ba cái bẫy, cả ba đã được **chạy thật** trên PostgreSQL 17 chứ không suy luận
([research.md](./research.md)):

1. `jsonb_array_elements_text` **ném lỗi** khi giá trị không phải mảng — đủ để trả 500 cho trang
   chi tiết của một sản phẩm đang bán bình thường. Chặn bằng một phép `jsonb_typeof` ([R1](./research.md)).
2. `jsonb_agg` trên không dòng nào trả **`NULL`, không phải `[]`** — tức là ca "sản phẩm không cần
   quyền nào" sẽ 500 nếu không `COALESCE` ngay trong SQL ([R2](./research.md)).
3. `jsonb_typeof(...) <> 'array'` trả `NULL` khi cột `NULL`. Dùng `IS DISTINCT FROM` để biểu thức
   **tự đúng một mình**, không phải dựa vào lớp `COALESCE` ở ngoài ([R3](./research.md) — đo lại
   cho thấy hai cách viết cho kết quả như nhau *khi* lớp đó còn đó, nên đây là độ bền chứ không
   phải sửa lỗi fail-open).
4. Subquery tương quan không tìm thấy dòng trả **`NULL`, không phải `false`** → cả hai cột mới đều
   cần `COALESCE` ngoài cùng (`'[]'::jsonb` và `true`). Ca này lọt qua bảy ca kiểm đầu tiên vì
   chúng dùng `VALUES`, nơi dòng luôn tồn tại ([R3](./research.md)).

**Mảng rỗng và "không biết" là hai trạng thái khác nhau.** Đây là toàn bộ lý do tồn tại của cờ
thứ hai: nếu gộp, một bản phát hành dữ liệu hỏng hiển thị y hệt một sản phẩm vô hại.

## Technical Context

**Language/Version**: TypeScript trên Node 24, NestJS 11, ESM

**Primary Dependencies**: `nestjs-zod`, `zod` v4, Prisma 7.10.1 (`$queryRaw`). Không thêm dependency nào.

**Storage**: PostgreSQL 17. **0 migration** — tính năng chỉ đọc (FR-011).

**Testing**: vitest. Test schema commit được **nhưng bắt buộc `vi.mock('.../system.constant.ts')`**:
`marketplace-product.model.ts` import `DEFAULT_LIMIT` → `system.constant` → `config`, mà `config.ts`
gọi `process.exit(1)` khi thiếu `.env` → không mock là **chết cả file test** trên CI, không phải
trượt một case ([R6](./research.md)). Test chạm repo/service để local, đặt tên `*.local.spec.ts`.
Nghiệm thu hành vi chạy trên bản `dist`, không phải `start:dev`.

**Target Platform**: Linux container, deploy khi merge vào `staging`

**Project Type**: Web service (REST API đơn khối)

**Performance Goals**: không mục tiêu riêng. Số lượt truy vấn của trang chi tiết **giữ nguyên ở 2**
(dòng chi tiết + danh sách offer): hai cột mới nằm trong lượt thứ nhất, tra `WorkflowRevision` theo
khoá chính ([R4](./research.md)).

**Constraints**:
- Trang danh sách **không được đụng tới** (FR-007), và điều này phải giữ ở **cả hai tầng**:
  SQL thì phép chiếu chỉ vào `DETAIL_COLUMNS`, không vào `eligibleProductSource` dùng chung cho
  đếm và danh sách; TypeScript thì ánh xạ hai trường mới đặt trong `getPublicDetail`, **không**
  trong `toSummaryOutput` — hàm đó phục vụ cả từng thẻ của trang danh sách
- Không ca dữ liệu nào được thành lỗi hệ thống — ba bẫy ở mục Summary
- Mọi quy tắc fail-closed nằm ở **một tầng duy nhất** (SQL), TypeScript không có nhánh quyết định
- Tên và mô tả quyền trả **nguyên văn**, cấm biến đổi (FR-003a)

**Scale/Scope**: 0 route mới, 0 migration, **2 file nguồn sửa**, 1 file test thêm. Không file nào bị xoá.

**Không còn `NEEDS CLARIFICATION` nào.** Sáu quyết định mở đã được chủ repo chốt trong hai vòng
ngày 2026-12-10; phần kỹ thuật còn lại đã đo xong ở R1–R3.

## Constitution Check

*GATE: phải qua trước Phase 0. Kiểm lại sau Phase 1.*

| Nguyên tắc | Kết quả | Căn cứ |
|---|---|---|
| **I. Ranh giới xác thực bằng Zod** | ✅ Qua | Hai trường mới khai báo trong `marketplace-product.model.ts`; DTO sinh ra từ chính schema đó qua `createZodDto`, không có đường vòng. |
| **II. Route nào, Permission nào** | ✅ Qua, không áp dụng | **Không route mới** (FR-008) → không permission mới, không cần seed, không rủi ro 403 sau deploy. Route sẵn có vẫn `@IsPublic()` như trước. |
| **III. Migration đi trước** | ✅ Qua, không áp dụng | 0 thay đổi `schema.prisma`, 0 migration (FR-011). Bước 7 của [quickstart](./quickstart.md) chứng minh bằng `migrate diff`. |
| **IV. Cổng chất lượng** | ✅ Qua | `lint` + `test` + `build` ở Bước 6 quickstart. Không dùng `--no-verify`. |
| **V. Quyết định rõ ràng** | ✅ Qua | Không phải thay đổi hạ tầng, nhưng vẫn đi đúng quy trình spec-kit. Sáu quyết định ghi ở mục Clarifications, **không cái nào tự quyết thay chủ repo**. |
| **VI. Đơn giản / YAGNI** | ✅ Qua | Không abstraction mới, không feature flag. Dùng lại đúng mẫu cột con tương quan mà `media` đang dùng trong cùng file. Đã **từ chối** thêm cờ dẫn xuất `hasWarning` ([R5](./research.md)). |
| **Security & Secrets** | ✅ Qua | Không secret. FR-010 giới hạn phản hồi đúng bốn trường, không lộ cấu trúc workflow. Route công khai nhưng chỉ phơi thông tin mà người mua **cần** để quyết định. |
| **Development Workflow** | ✅ Qua | Không tạo module mới; sửa trong `src/routes/product/` sẵn có. Prettier + oxlint như thường lệ. |

**Vi phạm cần biện minh: không có.** Mục Complexity Tracking để trống.

### Kiểm lại sau Phase 1

Thiết kế không sinh thêm tầng, bảng, route hay dependency nào so với lúc kiểm trước. **Kết quả
không đổi: 8/8 qua.** Một điều chỉnh duy nhất phát sinh từ Phase 0: SC-004 của spec ghi "một lượt
truy vấn", sai với hiện trạng (trang chi tiết **vốn đã** chạy 2 lượt). Đã sửa thành "không phát
sinh thêm lượt truy vấn nào" — sửa ở spec chứ không diễn giải lại trong plan.

## Project Structure

### Documentation (this feature)

```text
specs/015-capability-warning/
├── plan.md                                  # File này
├── spec.md                                  # Đặc tả + 6 quyết định đã chốt
├── research.md                              # Phase 0 — R1..R7, đã chạy thật
├── data-model.md                            # Phase 1 — mô hình đọc, 0 thay đổi lược đồ
├── quickstart.md                            # Phase 1 — 6 bước nghiệm thu + bảng 8 mục
├── contracts/
│   ├── marketplace-product-detail.md        # Hình dạng phản hồi + 4 ví dụ
│   └── shape-check.sql                      # Câu kiểm 7 ca, chạy lại được
├── checklists/requirements.md
└── tasks.md                                 # Phase 2 — /speckit-tasks sinh, KHÔNG phải plan
```

### Source Code (repository root)

```text
src/routes/product/
├── marketplace-product.model.ts    # SỬA: + PublicProductCapabilityOutput, + 2 trường
├── marketplace-product.repo.ts     # SỬA: + 2 cột vào DETAIL_COLUMNS, + kiểu dòng, + ánh xạ
├── marketplace-product.dto.ts      # KHÔNG ĐỔI — DTO sinh từ model
├── marketplace-product.service.ts  # KHÔNG ĐỔI — chỉ chuyển tiếp
├── marketplace-product.controller.ts # KHÔNG ĐỔI
└── test/
    └── marketplace-product.model.spec.ts   # THÊM: test schema thuần, commit được
```

Ngoài repo (không commit, `.gitignore` đã chặn):

```text
specs/015-capability-warning/fixtures.local.sql   # dữ liệu 4 ca cho DB local
```

**Structure Decision**: giữ nguyên bố cục module theo route của repo. Tính năng nằm gọn trong
`src/routes/product/`, không chạm module nào khác. Hai file không đổi (`service`, `controller`) là
bằng chứng phép chiếu nằm đúng tầng: dữ liệu được định hình ở nơi nó được đọc, không rải logic
dọc các tầng.

## Complexity Tracking

> Không có vi phạm Constitution Check nào cần biện minh.

## Ghi chú về nhánh

Spec và plan đang nằm trên `feat/wallet-split` vì cây làm việc còn phần wallet-split chưa commit.
Ba thư mục test chưa track của nhánh đó **đi theo mọi lần đổi nhánh**, nên cắt nhánh bây giờ sẽ
đẩy chúng sang một nhánh không có code ví — test mồ côi, import gãy.

Trình tự đúng: chủ repo commit hoặc stash phần wallet-split trước → cắt `feat/capability-warning`
từ `staging` → chuyển thư mục spec sang → mới bắt đầu sửa code.

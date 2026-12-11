# Phase 1 — Data Model: Cảnh báo quyền nhạy cảm

**Spec**: [spec.md](./spec.md) · **Research**: [research.md](./research.md) · **Ngày**: 2026-12-10

## Không có thay đổi lược đồ

**0 migration. 0 cột mới. 0 bảng mới. 0 ràng buộc mới.** Tính năng chỉ đọc những gì đã tồn tại
(FR-011). Mục này mô tả *mô hình đọc*, không phải thay đổi cấu trúc.

Hệ quả thực tế: không cần `prisma migrate`, không cần `prisma generate`, không có bước deploy nào
phải chạy trước app, và không có rủi ro nào thuộc loại mà Nguyên tắc III canh chừng.

## Đường đi dữ liệu

```
Product.currentReleaseId
  └─> ProductRelease.submissionId
        └─> Submission.workflowRevisionId
              └─> WorkflowRevision.runtimeIr -> 'requiredCapabilities'   (mảng CODE)
                    └─> Capability.code                                  (name, description, isSensitive)
```

Bốn mắt xích đầu **đã nằm sẵn** trong truy vấn chi tiết hiện tại, trừ `WorkflowRevision`. Mắt xích
cuối là bắt buộc vì `isSensitive` chỉ tồn tại ở bảng `Capability` — không có trong `runtimeIr`,
không có trong gói cài đặt.

## Các thực thể được đọc

| Bảng | Cột dùng tới | Vai trò |
|---|---|---|
| `WorkflowRevision` | `id`, `runtimeIr` | nguồn danh sách mã quyền của bản phát hành |
| `Capability` | `code`, `name`, `description`, `isSensitive`, `deletedAt` | danh mục để tra nghĩa của từng mã |

`WorkflowRevision.capabilityManifest` **cố ý không dùng**, dù nó chứa cùng loại dữ liệu và không
nullable. Lý do và bằng chứng về ca lệch trên production: mục Rủi ro đã biết của spec.

`Capability.deletedAt` được lọc khi tra, nhưng mã bị xoá mềm **vẫn hiện** trong kết quả dưới dạng
chưa tra được (fail-closed, FR-005) — lọc ở đây nghĩa là "không tra được nghĩa", không phải "bỏ đi".

## Mô hình đọc trả về

```
PublicProductDetailOutput
├── …mọi trường hiện có, không đổi…
├── requiredCapabilities : Capability[]   ← mới, luôn là mảng
└── requiredCapabilitiesUnknown : boolean ← mới, luôn có mặt

Capability
├── code        : string
├── name        : string          (= code khi không tra được)
├── description : string | null   (null khi không tra được)
└── isSensitive : boolean         (true khi không tra được)
```

Hình dạng JSON đầy đủ và 4 ví dụ: [`contracts/marketplace-product-detail.md`](./contracts/marketplace-product-detail.md).

### Quy tắc dẫn xuất

| Quy tắc | Nguồn | Tầng chịu trách nhiệm |
|---|---|---|
| Mảng sắp theo `code` tăng dần | FR-004 | SQL (`ORDER BY` trong `jsonb_agg`) |
| Mã không tra được vẫn giữ, coi là nhạy cảm | FR-005 | SQL (`LEFT JOIN` + `COALESCE`) |
| Không đọc được dữ liệu quyền → cờ bật | FR-006 | SQL (`jsonb_typeof ... IS DISTINCT FROM 'array'`) |
| Mảng rỗng thay cho `NULL` | R2 | SQL (`COALESCE(..., '[]'::jsonb)`) |
| Cờ mặc định `true` khi không tra được dòng revision | R3 | SQL (`COALESCE(..., true)` ngoài cùng) |
| Tên/mô tả trả nguyên văn | FR-003a | không tầng nào — cấm biến đổi |

Toàn bộ nằm ở SQL. TypeScript chỉ nhận và chuyển tiếp, không có nhánh `if` nào quyết định ngữ
nghĩa — nên không có chỗ cho hai tầng hiểu khác nhau về cùng một ca.

## Ba trạng thái và ranh giới giữa chúng

| Trạng thái | mảng | cờ | Khi nào |
|---|---|---|---|
| Không cần quyền | `[]` | `false` | `runtimeIr.requiredCapabilities` là `[]` |
| Có quyền | có mục | `false` | là mảng không rỗng |
| Không xác định được | `[]` | `true` | cột `NULL`, thiếu khoá, hoặc giá trị không phải mảng |

Ranh giới giữa hàng 1 và hàng 3 là lý do tồn tại của cờ. Nếu gộp hai hàng này, một bản phát hành
dữ liệu hỏng sẽ hiển thị y hệt một sản phẩm vô hại — đúng điều FR-006 cấm.

## Ảnh hưởng tới nơi khác

| Nơi | Ảnh hưởng |
|---|---|
| `GET /marketplace/products` (danh sách) | **Không** — với điều kiện giữ ở cả hai tầng: phép chiếu chỉ ở `DETAIL_COLUMNS` (R4), và ánh xạ chỉ ở `getPublicDetail`. Đặt nhầm vào `toSummaryOutput` là hai trường mới rò sang từng thẻ danh sách, dù SQL đã đúng. |
| Câu đếm phân trang | **Không**. Dùng chung `eligibleProductSource`, không bị đụng. |
| API quản lý release | **Không**. Vẫn trả `requiredCapabilities` dạng mã trần như cũ. |
| Bảng `Permission` | **Không**. Không route mới (FR-008). |
| Gói cài đặt / launcher | **Không**. Chỉ đọc, không sinh lại gói nào. |

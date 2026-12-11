# Contract: `GET /api/v1/marketplace/products/:productId`

**Spec**: [spec.md](../spec.md) · **Trạng thái**: đề xuất, chưa implement

Đây là nơi duy nhất để phía frontend đọc hình dạng phản hồi. Hai trường được **thêm**, không trường
nào bị đổi hay bỏ.

## Thay đổi

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `requiredCapabilities` | `Capability[]` | **Mới.** Luôn là mảng, không bao giờ `null`. |
| `requiredCapabilitiesUnknown` | `boolean` | **Mới.** Luôn có mặt. |

Mọi trường cũ (`id`, `name`, `slug`, `shortDescription`, `description`, `usageInstructions`,
`publisher`, `currentRelease`, `minimumSubscriptionOffer`, `media`, `offers`) giữ nguyên.

### `Capability`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `code` | `string` | Mã định danh quyền, ví dụ `android.device.control`. |
| `name` | `string` | Tên hiển thị. Khi không tra được trong danh mục, **bằng chính `code`**. |
| `description` | `string \| null` | Nguyên văn từ danh mục. `null` khi không tra được. |
| `isSensitive` | `boolean` | Khi không tra được, **luôn `true`** (fail-closed, FR-005). |

Mảng được sắp theo `code` tăng dần, ổn định giữa các lần gọi (FR-004).

## Ba trạng thái phía frontend phải phân biệt

| Trạng thái | `requiredCapabilities` | `requiredCapabilitiesUnknown` | Hiển thị |
|---|---|---|---|
| Không cần quyền nào | `[]` | `false` | Không cảnh báo |
| Có quyền | có phần tử | `false` | Cảnh báo **nếu** tồn tại phần tử `isSensitive: true` |
| Không xác định được | `[]` | `true` | **Cảnh báo** (FR-006a) |

Quy tắc một dòng cho phía hiển thị:

```ts
const hasWarning =
  data.requiredCapabilitiesUnknown || data.requiredCapabilities.some((c) => c.isSensitive)
```

Mảng rỗng **không** đủ để kết luận sản phẩm vô hại — phải xét cờ. Đây chính là chỗ dễ sai nhất
của contract này.

## Ví dụ

### 1. Sản phẩm cần một quyền nhạy cảm (ca phổ biến nhất hiện nay)

```json
{
  "data": {
    "id": "90459a73-680a-407d-8154-6e9539f389af",
    "name": "TikTok Auto Like",
    "requiredCapabilities": [
      {
        "code": "android.device.control",
        "name": "Android Device Control",
        "description": "Allows a workflow to send interaction commands to an Android device.",
        "isSensitive": true
      }
    ],
    "requiredCapabilitiesUnknown": false
  }
}
```

Mô tả là tiếng Anh viết cho lập trình viên. Đây là **cố ý** — hệ thống trả nguyên văn, phía hiển
thị tự chuyển ngữ (FR-003a). Đừng báo đây là lỗi dữ liệu.

### 2. Sản phẩm không cần quyền nào

```json
{
  "data": {
    "requiredCapabilities": [],
    "requiredCapabilitiesUnknown": false
  }
}
```

### 3. Không xác định được quyền

```json
{
  "data": {
    "requiredCapabilities": [],
    "requiredCapabilitiesUnknown": true
  }
}
```

### 4. Mã quyền không còn trong danh mục (fail-closed)

```json
{
  "data": {
    "requiredCapabilities": [
      {
        "code": "android.legacy.something",
        "name": "android.legacy.something",
        "description": null,
        "isSensitive": true
      }
    ],
    "requiredCapabilitiesUnknown": false
  }
}
```

Quyền không tra được **không biến mất** khỏi danh sách và luôn được coi là nhạy cảm.

## Không đổi

- `GET /api/v1/marketplace/products` (danh sách) giữ nguyên, không có hai trường mới (FR-007).
- Cả hai route vẫn công khai, không cần đăng nhập, không cần đã mua (FR-009).
- Không permission mới, không route mới (FR-008).
- Mã lỗi giữ nguyên: sản phẩm không đủ điều kiện công khai vẫn trả `ProductNotFound` như trước,
  không phân biệt "không tồn tại" với "không đủ điều kiện".

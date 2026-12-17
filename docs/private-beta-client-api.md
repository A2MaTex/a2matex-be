# Bản dùng thử riêng tư — tài liệu ghép nối cho Studio và Launcher

Sáu route cho Studio, bốn route cho Launcher. Hai trong bốn route của Launcher cũng mở cho
publisher, vì họ xem và tải bản dùng thử của chính mình bằng chính Launcher.

Cập nhật: 2026-12-16. Nguồn: `specs/017-private-beta-share/`.

## 0. Ai đọc phần nào

| Mục | Studio | Launcher | Ghi chú |
| --- | :---: | :---: | --- |
| 1. Tổng quan | ✅ | ✅ | envelope, hai kênh, ba thứ dễ sai |
| 2. Dựng bản dùng thử | ✅ | — | nút Build và màn theo dõi tiến độ |
| 3. Mời và quản lý quyền | ✅ | — | mời, huỷ, xem ai giữ quyền, thu hồi |
| 4. Nhận lời mời | — | ✅ | hộp lời mời, chấp nhận, thư viện, tải gói |
| 5. Thư gửi publisher | 📖 | — | backend tự gửi; đọc để biết Studio **không** cần làm gì |
| 6. Quyền truy cập | ✅ | ✅ | vì sao gặp `403` trơn |

**Hai route Launcher mà publisher cũng dùng.** `GET /launcher/beta-products` (4.3) và
`GET /products/:productId/beta/package-download` (4.4) cấp cho **cả** PUBLISHER lẫn CUSTOMER:
một publisher mở Launcher sẽ thấy và tải được bản dùng thử của chính mình qua quan hệ sở hữu
(`accessSource: "OWNER"`), không cần tự mời. Studio **không** gọi hai route này — Studio theo
dõi bản dùng thử qua mục 2.2.

Nói ngắn: **Studio là nơi tạo ra bản dùng thử và quyết ai được dùng. Launcher là nơi nhận và
chạy nó.** Không route nào dùng chung giữa hai bên ngoài hai cái vừa nêu.

---

## 1. Tổng quan

| | |
| --- | --- |
| Base URL (production) | `https://api.a2matex.com/api/v1` |
| Base URL (local) | `http://localhost:9999/api/v1` |
| Authorization | `Authorization: Bearer <accessToken>` cho **mọi** route dưới đây |
| Swagger | `<base>/docs` |

Envelope giống phần còn lại của API:

```json
{ "data": {}, "statusCode": 200 }
```

Lỗi không có `data`:

```json
{ "statusCode": 404, "message": "Error.InvitationNotFound" }
```

Lỗi validate (422) thì `message` là mảng:

```json
{ "statusCode": 422, "message": [{ "message": "Unrecognized key: \"projectId\"", "path": "" }] }
```

### Hai kênh, không trộn

Một sản phẩm có thể có **hai con trỏ độc lập**:

| | `currentReleaseId` | `betaReleaseId` |
| --- | --- | --- |
| Ai thấy | khách đã mua | người được mời + chủ sở hữu |
| Duyệt | admin duyệt thủ công | tự chấp nhận sau khi quét sạch |
| Quyền | `channel = PUBLIC` | `channel = PRIVATE` |

Một người có thể giữ **cả hai** trên cùng sản phẩm. Thư viện công khai
(`GET /launcher/products`) **không bao giờ** trả bản dùng thử, và ngược lại.

### Ba thứ dễ sai nhất

1. **Mọi thân yêu cầu đều `.strict()`.** Gửi thừa một khoá là `422` kèm tên khoá, không bị
   bỏ qua lặng lẽ. Đặc biệt: `POST /projects/:projectId/beta/build` nhận `projectId` ở
   **đường dẫn**, gửi thêm trong thân sẽ bị từ chối.
2. **Phân biệt "chưa có" và "không phải của bạn" đều trả `404`.** Có chủ đích: `403` sẽ xác
   nhận bản ghi đó tồn tại.
3. **Tải gói beta có route riêng**, không dùng `/products/:id/package-download` (đường đó chỉ
   kiểm quyền `PUBLIC`).

---

## 2. Studio — dựng bản dùng thử

### 2.1 Tạo lượt dựng

```http
POST /projects/:projectId/beta/build
```

```jsonc
{
  "sourceDraftVersion": 7,
  "changelog": "Sửa bước đăng nhập"   // không bắt buộc, mặc định "Beta build", tối đa 2000 ký tự
}
```

`202` → `{ "id": "<submissionId>" }`. Lượt dựng chạy trên hàng đợi; dùng `id` để theo dõi ở
mục 2.2.

Server tự điền phiên bản `0.0.1-beta.<N>` với `N` là số hiệu submission của sản phẩm — nên
số **có thể nhảy cách** nếu một lượt dựng trước đó trượt. Đó là hành vi đúng, không phải lỗi.

| Mã | Khi nào |
| --- | --- |
| `404 Error.ProjectNotFound` | project không tồn tại, hoặc không thuộc publisher đang gọi |
| `409 Error.PrivateBuildAlreadyRunning` | đã có một lượt dựng riêng tư đang chạy cho sản phẩm này |
| `409 Error.WorkflowRevisionDraftVersionConflict` | `sourceDraftVersion` không khớp bản nháp hiện tại; `details.currentVersion` cho số đúng |
| `422` | thân sai — thiếu `sourceDraftVersion`, sai kiểu, hoặc thừa khoá |

Một bản nháp có thể dựng **đồng thời** bản riêng tư và nộp bản công khai: hai kênh không
tranh nhau slot.

### 2.2 Theo dõi tiến độ

```http
GET /projects/:projectId/beta
```

```jsonc
{
  "currentBeta": {                 // null nếu chưa có bản nào phát hành
    "releaseId": "uuid",
    "version": "0.0.1-beta.3",
    "packageHash": "<64 hex>",     // có thể null nếu đang dựng
    "publishedAt": "2026-12-16T10:00:00.000Z"
  },
  "activeBuild": {                 // null khi KHÔNG có lượt nào đang chạy
    "submissionId": "uuid",
    "status": "PENDING_SCAN | READY_FOR_REVIEW | APPROVED",
    "scanStatus": "QUEUED | RUNNING | PASSED",
    "createdAt": "2026-12-16T09:58:00.000Z"
  },
  "buildFailure": {                // đóng gói hỏng SAU khi quét sạch
    "submissionId": "uuid",
    "code": "FAILED"               // có thể null
  },
  "lastFailure": {                 // workflow sai — quét không qua
    "submissionId": "uuid",
    "scanStatus": "FAILED_VALIDATION | FAILED_COMPILATION | ERROR",
    "findings": [
      { "code": "E_NODE", "severity": "ERROR", "message": "...", "nodeId": "...", "details": {} }
    ]
  }
}
```

**`activeBuild` và `buildFailure` nói hai chuyện khác nhau**, Studio nên hiển thị khác nhau:

| Trạng thái | Ý nghĩa | Nút Build |
| --- | --- | --- |
| `activeBuild != null` | đang quét hoặc đang đóng gói | vô hiệu |
| `lastFailure != null` | **workflow sai** — hiện `findings`, bảo người dùng sửa | bật |
| `buildFailure != null` | **đóng gói hỏng**, workflow không sao — bảo thử lại | bật |
| cả ba `null` | rảnh | bật |

`activeBuild` tắt ngay khi bản phát hành chuyển khỏi `BUILDING`, nên nó **không** quay vòng
mãi sau một lượt dựng xong.

`findings` được trả **nguyên văn** như trình quét ghi, để Studio đối chiếu được với màn
validate tại chỗ.

| Mã | Khi nào |
| --- | --- |
| `404 Error.ProjectNotFound` | project không tồn tại **hoặc** chưa từng dựng beta **hoặc** không phải của bạn |

---

## 3. Studio — mời và quản lý quyền

### 3.1 Gửi lời mời

```http
POST /products/:productId/invitations
```

```jsonc
{
  "email": "tester@example.com",
  "startsAt": "2026-12-16T00:00:00+07:00",   // ISO 8601 CÓ offset
  "expiresAt": "2027-01-16T00:00:00+07:00"
}
```

`200` (không phải `201`: mời trùng trả lại lời mời đang treo, không tạo bản ghi thứ hai):

```jsonc
{
  "id": "uuid",
  "status": "PENDING",
  "receiver": { "username": "nguoinhan" },   // KHÔNG trả email
  "startsAt": "...", "expiresAt": "...", "createdAt": "..."
}
```

Hai mốc thời gian là **tuyệt đối**, chốt lúc gửi. Người nhận chấp nhận muộn thì mất phần thời
gian đã trôi — đánh đổi để publisher thấy đúng ngày kết thúc.

| Mã | Khi nào |
| --- | --- |
| `404 Error.ProductNotFound` | sản phẩm không tồn tại hoặc không phải của bạn |
| `422 Error.InvitationReceiverNotFound` | địa chỉ thư chưa có tài khoản |
| `422 Error.InvitationReceiverNotCustomer` | có tài khoản nhưng không phải khách hàng đang hoạt động |
| `422 Error.InvitationSelfNotAllowed` | tự mời chính mình — chủ sở hữu đã có đường riêng |
| `422 Error.InvitationNoBetaRelease` | sản phẩm chưa có bản dùng thử nào |
| `422 Error.InvitationPeriodInvalid` | `expiresAt` ≤ `startsAt`, hoặc đã nằm trong quá khứ |
| `409 Error.InvitationRateLimitExceeded` | quá 20 lời mời trong 1 giờ cho mỗi publisher |

Bốn mã `422` phân biệt rõ để publisher biết sửa gì. Chúng chỉ đến được sau khi **quyền sở
hữu sản phẩm đã được xác minh**, nên không dùng route này để dò tài khoản được.

### 3.2 Huỷ lời mời chưa ai bấm

```http
DELETE /invitations/:invitationId
```

`204`, không thân. Huỷ lần hai cũng `204` — bấm lại không phải lỗi.

| Mã | Khi nào |
| --- | --- |
| `404 Error.InvitationNotFound` | không tồn tại, hoặc không thuộc sản phẩm của bạn |
| `409 Error.InvitationAlreadyAccepted` | đã được chấp nhận — dùng route thu hồi ở 3.4 |

### 3.3 Xem ai đang giữ quyền

```http
GET /products/:productId/private-entitlements?page=1&limit=10
```

```jsonc
{
  "items": [{
    "entitlementId": "uuid",
    "customer": { "username": "nguoinhan" },
    "status": "ACTIVE | REVOKED",
    "startsAt": "...", "expiresAt": "..."     // expiresAt có thể null
  }],
  "totalItems": 1, "page": 1, "limit": 10, "totalPages": 1
}
```

**Chỉ** trả quyền dùng thử. Quyền đã mua của cùng người trên cùng sản phẩm **không** xuất
hiện ở đây, và quyền truy cập của chính chủ sở hữu cũng không.

### 3.4 Thu hồi quyền

```http
DELETE /products/:productId/private-entitlements/:entitlementId
```

```jsonc
{ "reason": "Đợt dùng thử kết thúc" }   // bắt buộc, 1–500 ký tự, ghi vào vết kiểm toán
```

`204`.

| Mã | Khi nào |
| --- | --- |
| `404 Error.PrivateEntitlementNotFound` | không tồn tại, không thuộc sản phẩm của bạn, **hoặc không phải quyền dùng thử** |
| `409 Error.PrivateEntitlementAlreadyRevoked` | đã thu hồi trước đó |
| `422` | thiếu `reason` |

Thu hồi **không ngắt phiên đang chạy** — phiếu đã cấp sống tới khi hết hạn tự nhiên. Nó chặn
phiên **mới**, chặn tải gói, và gỡ sản phẩm khỏi thư viện beta của người đó ngay.

Mời lại người đã bị thu hồi thì **dùng lại chính dòng quyền cũ**, `entitlementId` không đổi.

---

## 4. Launcher — nhận lời mời

### 4.1 Danh sách lời mời đang chờ

```http
GET /invitations/me?page=1&limit=10
```

```jsonc
{
  "items": [{
    "id": "uuid",
    "sender": { "username": "publisher01", "displayName": "Studio ABC" },
    "product": { "id": "uuid", "name": "Trợ lý đặt lịch" },   // name có thể null
    "startsAt": "...", "expiresAt": "...", "createdAt": "..."
  }],
  "totalItems": 1, "page": 1, "limit": 10, "totalPages": 1
}
```

Chỉ lời mời `PENDING`. Đã chấp nhận hoặc đã huỷ thì biến mất khỏi đây.

### 4.2 Chấp nhận

```http
POST /invitations/:invitationId/accept
```

`200`:

```jsonc
{
  "entitlementId": "uuid",
  "productId": "uuid",
  "channel": "PRIVATE",
  "startsAt": "...", "expiresAt": "..."
}
```

Chấp nhận lần hai trả **cùng** `entitlementId`, không cấp thêm quyền. Không sinh đơn hàng,
không sinh bút toán ví.

| Mã | Khi nào |
| --- | --- |
| `404 Error.InvitationNotFound` | không tồn tại, **hoặc không phải lời mời của bạn** |
| `409 Error.InvitationCancelled` | publisher đã huỷ |
| `409 Error.InvitationExpired` | đã quá `expiresAt` |
| `422 Error.InvitationReceiverNotCustomer` | tư cách khách hàng đã mất kể từ lúc được mời |

### 4.3 Thư viện bản dùng thử

```http
GET /launcher/beta-products
```

```jsonc
{
  "items": [{
    "productId": "uuid",
    "name": "Trợ lý đặt lịch",
    "shortDescription": null,
    "thumbnailUrl": "/api/v1/statics/images/<staticId>",   // có thể null
    "publisherDisplayName": "Studio ABC",
    "accessSource": "INVITATION",          // hoặc "OWNER"
    "entitlement": {                       // null khi accessSource = "OWNER"
      "id": "uuid", "startsAt": "...", "expiresAt": "..."
    },
    "currentBeta": {
      "id": "uuid",
      "version": "0.0.1-beta.3",
      "packageHash": "<64 hex>",
      "publishedAt": "...",
      "packageSize": 1048576,              // SỐ, không phải chuỗi
      "minimumLauncherVersion": "0.0.0",
      "minimumRuntimeVersion": "0.0.0"
    }
  }]
}
```

Không phân trang.

**`accessSource` quyết định cách hiển thị.** `OWNER` nghĩa là người đang đăng nhập là
publisher của sản phẩm — họ vào bằng quan hệ sở hữu, nên `entitlement` là `null` và không có
ngày hết hạn để hiện. Người vừa sở hữu vừa được mời chỉ thấy **một** mục, nhánh chủ sở hữu
thắng.

Ba điều khác với thư viện công khai:

- **Luôn là bản hiện hành.** Publisher dựng bản mới thì mục này tự đổi sang bản mới, không
  cần mời lại, không cần cấp lại quyền. Bản cũ biến mất.
- **Sản phẩm ở trạng thái nháp vẫn hiện.** Sản phẩm chỉ có bản dùng thử không bao giờ rời
  `DRAFT`, nên lọc theo trạng thái sẽ làm nó biến mất.
- **Danh sách rỗng, không phải `403`**, khi người gọi không thoả nhánh nào.

`minimumLauncherVersion` / `minimumRuntimeVersion` trả `1.0.0` cho mọi bản dùng thử —
publisher không khai hai giá trị này cho bản beta nên server khai hộ. Đây là **một hằng số,
không phải giá trị suy ra từ workflow**: con số đúng nằm ở `runtimeIr.minimumRuntimeVersion`,
tính bằng max qua các node thực dùng. Nếu một node nào đó đòi cao hơn `1.0.0`, lượt dựng sẽ
thất bại với `buildFailure.code = "PACKAGE_INPUT_INVALID"` và publisher nhận thư — chứ không
treo im lặng.

### 4.4 Tải gói

```http
GET /products/:productId/beta/package-download
```

**Không** nhận `releaseId`: route luôn trả bản dùng thử **hiện hành**.

```jsonc
{
  "package": {
    "productId": "uuid",
    "releaseId": "uuid",
    "version": "0.0.1-beta.3",
    "packageHash": "<64 hex>"
  },
  "fileName": "<productId>-0.0.1-beta.3.a2m",
  "packageSizeBytes": "7865",        // CHUỖI ở đây, khác với packageSize trong 4.3
  "downloadUrl": "https://...",      // URL đã ký, dùng ngay
  "expiresAt": "2026-12-16T10:15:00.000Z"
}
```

| Mã | Khi nào |
| --- | --- |
| `404 Error.BetaPackageUnavailable` | sản phẩm không tồn tại, chưa có bản dùng thử, hoặc gói đã bị thu hồi |
| `403 Error.PrivateBetaAccessDenied` | không giữ quyền `PRIVATE` còn hiệu lực và không phải chủ sở hữu; hoặc tài khoản bị khoá |

**Đây là route duy nhất tải được gói beta.** `GET /products/:productId/package-download` chỉ
kiểm quyền `PUBLIC` nên luôn từ chối người được mời.

Chủ sở hữu tải được **không cần bất kỳ lời mời hay quyền nào** — Launcher không phải xử lí gì
thêm, cùng một lời gọi cho cả hai nhánh.

---

## 5. Thư gửi publisher

Backend tự gửi, Studio không gọi gì:

| Khi nào | Nội dung |
| --- | --- |
| Workflow sai | danh sách lỗi, cắt ở 10 mục |
| Đóng gói hỏng | thông báo chung, không chi tiết kỹ thuật |
| Phát hành thành công | số hiệu phiên bản |

**Lỗi hạ tầng khi quét không sinh thư.** Trạng thái đọc được qua `GET /projects/:id/beta`
(`lastFailure.scanStatus = "ERROR"`), và publisher bấm Build lại được bình thường — một lượt
quét chết vì hạ tầng **không** khoá chức năng dựng.

---

## 6. Quyền truy cập

Mười route trên đều qua chốt phân quyền theo đường dẫn. Mỗi route cần một dòng `Permission`
scope `OWN` gán cho vai tương ứng:

| Route | Vai |
| --- | --- |
| `POST /projects/:projectId/beta/build` | PUBLISHER |
| `GET /projects/:projectId/beta` | PUBLISHER |
| `POST /products/:productId/invitations` | PUBLISHER |
| `DELETE /invitations/:invitationId` | PUBLISHER |
| `GET /products/:productId/private-entitlements` | PUBLISHER |
| `DELETE /products/:productId/private-entitlements/:entitlementId` | PUBLISHER |
| `GET /invitations/me` | CUSTOMER |
| `POST /invitations/:invitationId/accept` | CUSTOMER |
| `GET /launcher/beta-products` | PUBLISHER + CUSTOMER |
| `GET /products/:productId/beta/package-download` | PUBLISHER + CUSTOMER |

**Thiếu dòng nào thì route đó trả `403 Forbidden` trơn, không có mã lỗi nào chỉ ra nguyên
nhân.** Nếu client gặp `403` mà không phải `Error.PrivateBetaAccessDenied`, hỏi backend xem
permission đã seed chưa — đừng tự suy luận là lỗi logic.

SQL seed: `specs/017-private-beta-share/contracts/own-permissions.sql`.

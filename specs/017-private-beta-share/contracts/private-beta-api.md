# API Contract: Chia sẻ bản dùng thử riêng tư

**Spec**: [spec.md](../spec.md) · **Data model**: [data-model.md](../data-model.md) · **Ngày**: 2026-12-15

Tiền tố toàn cục `API_PREFIX` do `main.ts` đặt, không lặp lại ở đây. Mọi route đứng sau
`AccessTokenGuard` và **mỗi route phải có bản ghi phân quyền seed trong cùng thay đổi**
(Nguyên tắc II của constitution, FR-058).

---

## 1. Bảng route

| # | Method | Path | Scope | Permission |
|---|---|---|---|---|
| 1 | `POST` | `/projects/:projectId/beta/build` | OWN | mới |
| 2 | `GET` | `/projects/:projectId/beta` | OWN | mới |
| 3 | `POST` | `/products/:productId/invitations` | OWN | mới |
| 4 | `DELETE` | `/invitations/:invitationId` | OWN | mới |
| 5 | `GET` | `/invitations/me` | OWN | mới |
| 6 | `POST` | `/invitations/:invitationId/accept` | OWN | mới |
| 7 | `GET` | `/products/:productId/private-entitlements` | OWN | mới |
| 8 | `DELETE` | `/products/:productId/private-entitlements/:entitlementId` | OWN | mới |
| 9 | `GET` | `/launcher/beta-products` | OWN | mới |

**9 route, 8 permission mới.** Route 1 dùng lại permission sẵn có vì nó là cùng một hành động
nghiệp vụ (tạo lượt dựng), chỉ khác tham số.

Route 3 và 7/8 gắn vào `products` chứ không phải `projects`: quyền sở hữu và lời mời đều
quy chiếu về sản phẩm, và một dự án tương ứng đúng một sản phẩm nên không mất gì.

---

## 2. Tạo lượt dựng riêng tư

### `POST /projects/:projectId/beta/build`

> **Đã đổi so với bản đầu của tài liệu này.** Thiết kế ban đầu mở rộng `POST /submissions`
> bằng một trường `type`. Bỏ, vì thân công khai đòi `productId` + `releaseRequest` +
> `reviewContext` + header `Idempotency-Key` còn thân riêng tư đòi `projectId` +
> `changelog`: hợp nhất thành một union sẽ bắt mỗi nhánh mang một nửa số trường vô nghĩa.
> Xem bảng sai lệch của Phase 3 trong `tasks.md` (T049).

**Thân yêu cầu** — `projectId` nằm ở **đường dẫn**, không nằm trong thân:

```jsonc
{
  "sourceDraftVersion": 7,
  "changelog": "Sửa bước đăng nhập"   // không bắt buộc, mặc định "Beta build"
}
```

Thân là `.strict()`: gửi thêm bất kỳ khoá nào — kể cả `projectId` — trả `422` kèm tên khoá.
Đây là điều cố ý, cùng lý do với đoạn ngay dưới: một trường bị bỏ qua lặng lẽ là một trường
publisher tưởng đã đặt được.

So với `type: "PUBLIC"`, thân riêng tư **không nhận**: `version`, `minimumLauncherVersion`,
`minimumRuntimeVersion`, `reviewContext`. Gửi kèm các trường đó là lỗi xác thực, không phải bị
bỏ qua lặng lẽ — một trường bị bỏ qua lặng lẽ là một trường publisher tưởng đã đặt được.

**Server tự điền** (FR-006):

| Trường | Nguồn |
|---|---|
| `version` | Tự sinh `<major>.<minor>.<patch>-beta.<N>` — xem mục 2.1 |
| `minimumLauncherVersion` | `SystemSetting` |
| `minimumRuntimeVersion` | `SystemSetting` |
| `reviewContext` | `{}` — không có bước duyệt |

**Phản hồi `202`**

```jsonc
{ "id": "uuid" }
```

Giống hệt luồng công khai: chấp nhận yêu cầu, công việc chạy nền.

**Mã lỗi**

| Mã | Khi nào |
|---|---|
| `409` | Đã có một lượt dựng **riêng tư** đang quét cho sản phẩm này — tức `PENDING_SCAN` **và** trạng thái quét còn là đang xếp hàng hoặc đang chạy (FR-008, FR-008c). Lượt đã chuyển sang khâu đóng gói, hoặc có quét chết vì lỗi hạ tầng, **không** gây 409 |
| `422` | Dự án không có workflow hợp lệ, hoặc gửi kèm trường chỉ dành cho luồng công khai |
| `403` | Không phải publisher đang hoạt động, hoặc dự án không thuộc caller |

`409` phải nói rõ là lượt **riêng tư** đang chạy. Dùng chung thông báo với luồng công khai sẽ
đẩy publisher đi tìm ở trang quản lý submission và không thấy gì ([R6](../research.md)).

### 2.1 Quy tắc sinh số hiệu phiên bản

```text
0.0.1-beta.<Submission.number>
```

`N` là **số thứ tự lượt dựng của sản phẩm**, không phải số bản phát hành riêng tư. Số này được
cấp bên trong giao dịch tạo lượt dựng, sau khi đã khoá sản phẩm, nên hai lượt dựng song song
không thể nhận cùng một số ([R19](../research.md)).

Đếm bản phát hành sẽ **va chạm**: bản phát hành được tạo trong tiến trình xử lý nền ngoài mọi
khoá, nên hai lượt cùng sống sẽ tính ra cùng một số hiệu và lượt về sau gãy ở
`unique([productId, version])` — **sau khi đã quét và đóng gói xong**.

Số hiệu bản dùng thử sẽ có **khoảng trống** khi xen giữa là lượt dựng công khai hoặc lượt quét
chết. Chấp nhận được: FR-007 đòi tăng dần và không trùng, không đòi liên tục.

Pattern xác thực **chỉ dùng cho luồng riêng tư** ([R1](../research.md)):

```js
/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/
```

Pattern này **từ chối** số hiệu không hậu tố (`1.0.0` → lỗi). Chủ ý: một bản riêng tư không thể
mang số hiệu trông như bản công khai kể cả khi hàm sinh số có lỗi.

`STRICT_SEMANTIC_VERSION_PATTERN` dùng chung cho `node-catalog`, `studio-release`,
`workflow-compiler` **giữ nguyên từng ký tự**.

---

## 3. Trạng thái bản dùng thử

### `GET /projects/:projectId/beta`

Chủ dự án theo dõi tiến độ. Một route trả cả lượt đang chạy lẫn bản hiện hành, để Studio chỉ
phải gọi một chỗ.

**Phản hồi `200`**

```jsonc
{
  "currentBeta": {                       // null nếu chưa có bản nào
    "releaseId": "uuid",
    "version": "0.0.1-beta.3",
    "packageHash": "<64 ký tự hex>",
    "publishedAt": "2026-12-15T10:00:00.000Z"
  },
  "activeBuild": {                       // null nếu không có lượt nào đang chạy
    "submissionId": "uuid",
    "status": "PENDING_SCAN",
    "scanStatus": "RUNNING",
    "createdAt": "2026-12-15T10:05:00.000Z"
  },
  "lastFailure": {                       // null nếu lượt gần nhất không hỏng
    "submissionId": "uuid",
    "scanStatus": "FAILED_VALIDATION",
    "findings": [
      { "code": "NODE_MISSING_BINDING", "severity": "ERROR",
        "message": "Nút chưa gắn phần tử", "nodeId": "n_12" }
    ]
  }
}
```

`findings` trả **nguyên văn** từ kết quả quét đã lưu, cắt ở một số lượng trần. Không diễn giải
lại, không gộp — publisher cần đúng chuỗi mà trình quét sinh ra để đối chiếu với Studio.

---

## 4. Lời mời

### `POST /products/:productId/invitations`

```jsonc
{
  "email": "nguoinhan@example.com",
  "startsAt": "2026-12-16T00:00:00.000Z",
  "expiresAt": "2027-01-16T00:00:00.000Z"
}
```

Hai mốc là **tuyệt đối** (quyết định #10). Chấp nhận muộn thì mất phần đã trôi.

**Phản hồi `201`** (lời mời mới) hoặc **`200`** (đã có lời mời đang treo — FR-033)

```jsonc
{
  "id": "uuid",
  "status": "PENDING",
  "receiver": { "username": "nguoinhan" },   // KHÔNG trả email
  "startsAt": "2026-12-16T00:00:00.000Z",
  "expiresAt": "2027-01-16T00:00:00.000Z",
  "createdAt": "2026-12-15T10:00:00.000Z"
}
```

Phản hồi **không chứa email** người nhận. Publisher đã biết email vì chính họ gõ vào; trả lại
nó biến route này thành công cụ dò xem một email có tồn tại trong hệ thống không.

**Mã lỗi**

| Mã | Khi nào | FR |
|---|---|---|
| `422` | Email chưa có tài khoản | FR-027 |
| `422` | Người nhận không có tài khoản khách hàng đang hoạt động | FR-028 |
| `422` | Tự mời chính mình | FR-029 |
| `422` | Sản phẩm chưa có bản dùng thử nào | FR-030 |
| `422` | `expiresAt` ≤ `startsAt`, hoặc `expiresAt` trong quá khứ | FR-031 |
| `403` | Sản phẩm không thuộc caller | FR-044 |

Bốn mã `422` đầu dùng **mã lỗi khác nhau** trong thân phản hồi. Gộp chung thì publisher không
biết phải sửa gì.

**Giới hạn tần suất**: route này cho biết một email có tồn tại trong hệ thống hay không. Phải
có giới hạn tần suất theo caller, nếu không nó là máy dò tài khoản.

### `DELETE /invitations/:invitationId`

Publisher huỷ lời mời đang chờ (FR-041). `204` khi thành công.

| Mã | Khi nào |
|---|---|
| `404` | Không tồn tại, **hoặc** không thuộc sản phẩm của caller (FR-044) |
| `409` | Lời mời đã được chấp nhận — dùng route thu hồi quyền ở mục 5 |

`404` cho cả hai trường hợp đầu là có chủ đích: `403` sẽ xác nhận lời mời đó có thật.

### `GET /invitations/me`

Người nhận xem lời mời đang chờ của mình, có phân trang (FR-035).

```jsonc
{
  "items": [{
    "id": "uuid",
    "sender": { "username": "publisher01", "displayName": "Studio ABC" },
    "product": { "id": "uuid", "name": "Trợ lý đặt lịch" },
    "startsAt": "2026-12-16T00:00:00.000Z",
    "expiresAt": "2027-01-16T00:00:00.000Z",
    "createdAt": "2026-12-15T10:00:00.000Z"
  }],
  "totalItems": 1, "page": 1, "limit": 10, "totalPages": 1
}
```

Chỉ trả `status = PENDING`. Lời mời đã chấp nhận thể hiện ở thư viện bản dùng thử, không phải
ở đây.

### `POST /invitations/:invitationId/accept`

Thân rỗng. Cấp quyền và chuyển trạng thái trong **một giao dịch** (FR-036).

**Phản hồi `200`**

```jsonc
{
  "entitlementId": "uuid",
  "productId": "uuid",
  "channel": "PRIVATE",
  "startsAt": "2026-12-16T00:00:00.000Z",
  "expiresAt": "2027-01-16T00:00:00.000Z"
}
```

Gọi lại sau khi đã chấp nhận trả **đúng phản hồi cũ** (FR-038), chỉ cho người nhận hợp lệ.

| Mã | Khi nào | FR |
|---|---|---|
| `404` | Không tồn tại, hoặc caller không phải người nhận | FR-038 |
| `409` | Lời mời đã bị huỷ | — |
| `422` | Người nhận không còn tư cách khách hàng đang hoạt động | FR-039 |

**Chấp nhận đồng thời** (FR-037): giao dịch khoá dòng lời mời trước khi đọc trạng thái. Người
thua cuộc đọc được `ACCEPTED` và trả về kết quả của người thắng, không tạo quyền thứ hai.

**KHÔNG dùng lại `EntitlementService.grant()`** ([R13](../research.md)). Phương thức đó ném
`EntitlementProductNotActiveException` khi sản phẩm không ở trạng thái hoạt động, mà sản phẩm
chỉ có bản dùng thử thì nằm ở trạng thái nháp. Ràng buộc "chỉ cấp cho sản phẩm đang bán" là luật
của **đường admin cấp bù**, không phải luật chung. Đường chấp nhận lời mời tự ghi bản ghi quyền
của nó.

**Hình dạng bản ghi quyền được tạo** ([R15](../research.md)):

| Trường | Giá trị |
|---|---|
| `channel` / `status` | `PRIVATE` / `ACTIVE` |
| `grantSource` | `PRIVATE_SHARE` |
| `grantedById` | **`NULL` — bắt buộc** |
| `startsAt` / `expiresAt` | Hai mốc tuyệt đối ghi trong lời mời |
| `grantSnapshot` | `{ schemaVersion, invitationId, senderId, productId, acceptedAt }` |
| `latestOrderId`, `latestProductOfferId`, `oneTimePurchasedAt` | `NULL` |

`grantedById` **phải** rỗng: `Entitlement_granted_by_check` là tương đương hai chiều
(`grantSource = 'ADMIN_GRANT'` ⟺ `grantedById IS NOT NULL`). Ghi người gửi vào đó — việc rất tự
nhiên vì họ *đúng là* người chia sẻ — sẽ làm lệnh ghi hỏng **lúc chạy**, không lúc biên dịch.
Danh tính người gửi nằm trong `grantSnapshot`.

**Chấp nhận sau khi `expiresAt` đã trôi qua**: vẫn tạo quyền, và quyền đó hết hạn ngay. Đây là
hệ quả đã biết và chấp nhận của mốc thời gian tuyệt đối (spec, mục Edge Cases).

---

## 5. Thu hồi quyền

### `GET /products/:productId/private-entitlements`

Publisher xem ai đang giữ quyền dùng thử sản phẩm mình.

```jsonc
{
  "items": [{
    "entitlementId": "uuid",
    "customer": { "username": "nguoinhan" },
    "status": "ACTIVE",
    "startsAt": "2026-12-16T00:00:00.000Z",
    "expiresAt": "2027-01-16T00:00:00.000Z"
  }],
  "totalItems": 1, "page": 1, "limit": 10, "totalPages": 1
}
```

Chỉ trả dòng `channel = PRIVATE`. Quyền đã mua của cùng người trên cùng sản phẩm **không**
xuất hiện ở đây — publisher không có lý do nghiệp vụ nào để nhìn thấy nó qua route này.

### `DELETE /products/:productId/private-entitlements/:entitlementId`

Thu hồi (FR-042). `204` khi thành công.

```jsonc
// thân yêu cầu
{ "reason": "Đợt dùng thử kết thúc" }   // bắt buộc, ghi vào vết kiểm toán
```

| Mã | Khi nào |
|---|---|
| `404` | Không tồn tại, không thuộc sản phẩm của caller, **hoặc `channel` không phải PRIVATE** |
| `409` | Đã thu hồi trước đó |

Điều kiện `channel = PRIVATE` trong mệnh đề `404` là **chốt chặn an toàn**: thiếu nó, route này
thu hồi được quyền *đã mua* của khách hàng — publisher xoá được thứ người ta đã trả tiền.

Thu hồi đặt `status = REVOKED` và ghi vết. Phiên chạy đang còn hạn **không bị ngắt** (FR-043);
`evaluateUsage` sẵn có đã từ chối cấp phiên mới và từ chối gia hạn, nên phần này không phải
viết thêm ([R10](../research.md)).

---

## 6. Thư viện bản dùng thử

### `GET /launcher/beta-products`

Route **mới**, tách hoàn toàn khỏi `GET /launcher/products`. Truy vấn riêng, không chạm một ký
tự nào vào `listForCustomer` ([R9](../research.md)).

```jsonc
{
  "items": [{
    "productId": "uuid",
    "name": "Trợ lý đặt lịch",
    "shortDescription": null,              // có thể rỗng với sản phẩm riêng tư
    "thumbnailUrl": null,                  // có thể rỗng — không bắt buộc icon
    "publisherDisplayName": "Studio ABC",
    "accessSource": "INVITATION",          // hoặc "OWNER"
    "entitlement": {                       // null khi accessSource = "OWNER"
      "id": "uuid",
      "startsAt": "2026-12-16T00:00:00.000Z",
      "expiresAt": "2027-01-16T00:00:00.000Z"
    },
    "currentBeta": {
      "id": "uuid",
      "version": "0.0.1-beta.3",
      "packageHash": "<64 ký tự hex>",
      "packageSize": 1048576,
      "minimumLauncherVersion": "1.2.0",
      "minimumRuntimeVersion": "1.1.0",
      "publishedAt": "2026-12-15T10:00:00.000Z"
    }
  }]
}
```

`accessSource` cho Launcher biết vì sao mục này hiện ra. Hai nhánh hợp nhất:

```text
INVITATION  Entitlement channel = PRIVATE, ACTIVE, chưa thu hồi,
            startsAt <= now < expiresAt
OWNER       caller sở hữu PublisherAccount của sản phẩm — không cần Entitlement (FR-049b)
```

Cả hai nhánh `JOIN ProductRelease ON pr.id = p."betaReleaseId"`, nên **chỉ bản hiện hành** xuất
hiện (FR-022). Khác với thư viện công khai, truy vấn này **không** lọc
`p.status NOT IN ('DRAFT')` — sản phẩm chỉ có bản dùng thử nằm ở trạng thái nháp (FR-049).

Một người vừa sở hữu vừa được mời chỉ thấy **một** mục; nhánh chủ sở hữu thắng.

### Cổng `hasActiveCustomer` áp dụng cho nhánh nào

`launcher.service.ts:17` chặn caller không có tài khoản khách hàng đang hoạt động bằng
`Error.CustomerAccountRequired`. Áp nguyên cổng đó cho route này sẽ **khoá publisher ra khỏi
thư viện beta của chính họ** nếu họ chưa từng tạo tài khoản khách hàng — FR-049b không thành
lập.

```text
nhánh INVITATION  → GIỮ cổng hasActiveCustomer
                     (nhất quán với quyết định #11, vốn đã chặn ngay từ lúc mời)
nhánh OWNER       → BỎ QUA cổng
                     quyền truy cập đến từ quan hệ sở hữu, không từ tư cách khách hàng
```

Nghĩa là route này **không** gọi `hasActiveCustomer` một lần ở đầu như `getProductList` đang
làm. Nó kiểm tra bên trong từng nhánh. Caller không thoả nhánh nào nhận danh sách **rỗng**, không
phải `403` — nếu không, một người dùng thường sẽ phân biệt được "tôi không có quyền" với "sản
phẩm này không tồn tại".

Cửa tải gói (mục 7) **không** có vấn đề này: nhánh riêng tư đặt **trước** nhánh khách hàng nên
nó không bao giờ chạm tới `hasActiveCustomer`.

---

## 7. Tải gói bản dùng thử

**Không có route mới.** Dùng lại `GET /statics/files/:staticId/download-url` sẵn có, thêm một
nhánh kiểm tra **đứng trước** nhánh hiện tại trong `assertPackageFileAccess`
([R11](../research.md)).

```text
nếu staticId là packageStaticId của một ProductRelease có type = PRIVATE:
    cho qua nếu caller là admin (scope null)             — như hiện nay
    cho qua nếu caller sở hữu sản phẩm đó                 — FR-049b
    cho qua nếu caller giữ Entitlement channel = PRIVATE còn hiệu lực
                 VÀ release.id = product.betaReleaseId    — FR-022
    ngược lại 403
ngược lại: nhánh hiện tại, không đổi một ký tự
```

Nhánh hiện tại cho qua **mọi** caller có scope khác `null` — tức mọi publisher, không riêng chủ
sở hữu. Với gói riêng tư, điều đó làm FR-049c không thành lập, nên nhánh mới phải đứng **trước**
và tự quyết định, không rơi xuống nhánh cũ.

---

## 8. Cấp phiên chạy

**Không có route mới.** Thêm một phép đối chiếu trong `resourceEligibility`, sau khi đã có cả
bản phát hành và quyền ([R10](../research.md)):

```text
nếu release.type = PRIVATE:
    access.channel phải = PRIVATE           — FR-023
    release.id     phải = product.betaReleaseId   — FR-022
nếu release.type = PUBLIC:
    access.channel phải = PUBLIC            — FR-023
```

Bốn tổ hợp phải có ca kiểm riêng:

| Quyền | Bản phát hành | Kỳ vọng |
|---|---|---|
| PUBLIC | công khai | cho qua |
| PUBLIC | dùng thử | từ chối |
| PRIVATE | dùng thử hiện hành | cho qua |
| PRIVATE | dùng thử cũ | từ chối |

Chủ sở hữu đi đường riêng, không qua `Entitlement` — nhánh này phải xử lý được `access` rỗng
mà vẫn cho qua khi caller sở hữu sản phẩm.

---

## 9. Thư gửi publisher

Bốn mẫu thư, một mẫu cho mỗi kết quả (FR-050…FR-053). Tất cả gửi qua `EmailService` sẵn có,
chạy trong tiến trình xử lý nền ([R7](../research.md)).

| Mẫu | Kích hoạt | Nội dung |
|---|---|---|
| Workflow sai | `FAILED_VALIDATION` / `FAILED_COMPILATION` | Danh sách lỗi quét, cắt ở số lượng trần |
| Đóng gói hỏng | `BuildOutcome.INVALID` | Thông báo chung, không chi tiết kỹ thuật |
| Sẵn sàng | Phát hành thành công | Số hiệu phiên bản |

**Ba mẫu, không phải bốn.** Mẫu "lỗi hạ tầng khi quét" đã bị bỏ: `ConsumedMessage` không mang
số lượt thử nên handler không thể biết nó đang ở lượt cuối, và sửa hạ tầng hàng đợi để biết là
việc quyết định #15 đã cấm ([R7](../research.md)). Trạng thái `scanStatus = ERROR` vẫn đọc được
qua route theo dõi tiến độ ở mục 3.

**Chống gửi trùng** (FR-054): `idempotencyKey` của Resend, theo mẫu đã có ở
`email.service.tsx sendReportNotification`.

```text
idempotencyKey = "private-beta:<submissionId>:<scanAttempt>:<loại thư>"
```

Thông điệp Kafka bị giao lại nhiều lần vẫn chỉ sinh một thư cho mỗi loại.

**Thư không bao giờ chứa** (FR-055): khoá nội dung, thông tin xác thực, dữ liệu workflow thô,
địa chỉ email của người được mời.

---

## 10. Những gì KHÔNG đổi

Liệt kê tường minh để lúc review biết chỗ nào đáng ngờ nếu thấy nó bị sửa:

| Thành phần | Trạng thái |
|---|---|
| `GET /launcher/products` và `listForCustomer` | Không đổi một ký tự ([R9](../research.md)) |
| `STRICT_SEMANTIC_VERSION_PATTERN` | Không đổi ([R1](../research.md)) |
| Ràng buộc "một phiên bản nháp một bản đông cứng" của kênh công khai | Không đổi hiệu lực — chuyển thành chỉ mục bộ phận ([R14](../research.md)) |
| `Entitlement_granted_by_check` | Không nới ([R15](../research.md)) |
| Nhánh `PUBLIC` của `buildProductSnapshot` | Không đổi ([R2](../research.md)) |
| Đường admin duyệt (`submission-review`) | Không đổi — và phải có ca kiểm chứng minh |
| Chủ đề và handler Kafka | Không thêm, không đổi (quyết định #1) |
| `KafkaProvider` | Không đổi ([R7](../research.md)) |
| `unique([productId, version])` trên `ProductRelease` | Không đổi ([R1](../research.md)) |

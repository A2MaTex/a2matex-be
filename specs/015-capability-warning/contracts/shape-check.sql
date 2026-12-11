WITH wr(id, "runtimeIr") AS (
  VALUES
    ('one',     '{"requiredCapabilities":["android.device.control"]}'::jsonb),
    ('two',     '{"requiredCapabilities":["android.screen.capture","android.device.control"]}'::jsonb),
    ('empty',   '{"requiredCapabilities":[]}'::jsonb),
    ('nullir',  NULL::jsonb),
    ('nokey',   '{"entryNodeId":"n1"}'::jsonb),
    ('notarr',  '{"requiredCapabilities":{"oops":1}}'::jsonb),
    ('unknown', '{"requiredCapabilities":["android.legacy.ghost"]}'::jsonb)
)
SELECT wr.id,
  COALESCE((
    SELECT jsonb_agg(
             jsonb_build_object(
               'code', rc.code,
               'name', COALESCE(c.name, rc.code),
               'description', c.description,
               'isSensitive', COALESCE(c."isSensitive", true)
             ) ORDER BY rc.code
           )
    FROM jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(wr."runtimeIr"->'requiredCapabilities') = 'array'
                THEN wr."runtimeIr"->'requiredCapabilities'
                ELSE '[]'::jsonb END
         ) AS rc(code)
    LEFT JOIN "Capability" c ON c.code = rc.code AND c."deletedAt" IS NULL
  ), '[]'::jsonb) AS "requiredCapabilities",
  (jsonb_typeof(wr."runtimeIr"->'requiredCapabilities') IS DISTINCT FROM 'array')
    AS "requiredCapabilitiesUnknown"
FROM wr;

-- ---------------------------------------------------------------------------
-- Ca 8: dong WorkflowRevision khong ton tai (subquery tuong quan tra 0 dong).
-- Khoa ngoai Submission.workflowRevisionId ngan ca nay trong thuc te, nhung
-- fail-closed khong duoc dua vao mot rang buoc o noi khac de dung.
-- Ky vong: unknown_raw = NULL (SAI, fail-open), unknown_coalesced = t (DUNG).
-- ---------------------------------------------------------------------------
WITH s(id, "workflowRevisionId") AS (
  VALUES ('ghost', '00000000-0000-4000-8000-000000000000'::uuid)
)
SELECT s.id,
  (SELECT jsonb_typeof(wr."runtimeIr"->'requiredCapabilities') IS DISTINCT FROM 'array'
     FROM "WorkflowRevision" wr WHERE wr.id = s."workflowRevisionId") AS "unknown_raw",
  COALESCE((SELECT jsonb_typeof(wr."runtimeIr"->'requiredCapabilities') IS DISTINCT FROM 'array'
     FROM "WorkflowRevision" wr WHERE wr.id = s."workflowRevisionId"), true) AS "unknown_coalesced"
FROM s;

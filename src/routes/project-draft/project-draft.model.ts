import { z } from 'zod';
import { ProjectStatus } from '../../shared/constants/project.constant.ts';
import { zDate } from '../../shared/utils/zod.ts';
import { callApiGraphPreflight } from '../workflow-validation/workflow-validation.model.ts';
import { parseCallApiJson } from '../node-catalog/call-api.model.ts';

const ProjectDraftJsonObject = z.record(z.string(), z.json());
const DraftEditorGraph = parseCallApiJson(ProjectDraftJsonObject, callApiGraphPreflight);
const DraftRuntimeIr = parseCallApiJson(ProjectDraftJsonObject.nullable(), callApiGraphPreflight);

export const SaveProjectDraftInput = z
  .object({
    expectedVersion: z.number().int().nonnegative().safe(),
    editorGraph: DraftEditorGraph,
    inputSchema: ProjectDraftJsonObject,
    runtimeIr: DraftRuntimeIr,
    validationSummary: ProjectDraftJsonObject,
  })
  .strict();

export const ProjectDraftSyncOutput = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  savedAt: zDate(),
});

export const ProjectDraftOutput = ProjectDraftSyncOutput.extend({
  projectId: z.uuid(),
  editorGraph: DraftEditorGraph,
  inputSchema: ProjectDraftJsonObject,
  runtimeIr: DraftRuntimeIr,
  validationSummary: ProjectDraftJsonObject,
});

export const GetProjectDraftOutput = z.object({
  projectStatus: z.enum([ProjectStatus.ACTIVE, ProjectStatus.ARCHIVED]),
  draft: ProjectDraftOutput.nullable(),
});

export type SaveProjectDraftInputType = z.infer<typeof SaveProjectDraftInput>;
export type ProjectDraftSyncOutputType = z.infer<typeof ProjectDraftSyncOutput>;
export type ProjectDraftOutputType = z.infer<typeof ProjectDraftOutput>;

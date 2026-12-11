import { Injectable } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { NodeDefinitionCatalogContract } from '../node-catalog/node-definition.model.ts';
import { ProjectNotFoundException } from '../project/project.error.ts';
import type { ActivePermissionScope } from '../../shared/decorators/active-permission-scopes.decorator.ts';
import { ProjectAccessPolicy } from '../../shared/services/project-access.policy.ts';
import {
  WORKFLOW_NODE_DEFAULT_MAX_ATTEMPTS,
  WORKFLOW_NODE_DEFAULT_RETRY_DELAY_MS,
  WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES,
  WorkflowBindingKind,
  WorkflowValidationDiagnosticCode,
} from '../../shared/constants/workflow-validation.constant.ts';
import {
  EditorGraph,
  EditorGraphBinding,
  WorkflowNodeDefinition,
  type EditorGraphBindingType,
  type EditorGraphType,
  type WorkflowValidationDiagnosticType,
} from '../workflow-validation/workflow-validation.model.ts';
import {
  buildEditorGraphContractErrors,
  buildValidationOutput,
  editorGraphHasCycle,
  hasGraphLimitError,
  validateEditorGraphCatalog,
  validateEditorGraphTopology,
} from '../workflow-validation/validator/editor-graph.validator.ts';
import {
  RUNTIME_IR_FORMAT_VERSION,
  RUNTIME_IR_DYNAMIC_TARGETING_MINIMUM_VERSION,
  DYNAMIC_TARGETING_NODE_TYPES,
  RUNTIME_IR_CONTROLLED_LOOP_MINIMUM_VERSION,
  RUNTIME_IR_POST_DELAY_MINIMUM_VERSION,
  RUNTIME_IR_PUBLISHER_MESSAGES_MINIMUM_VERSION,
  RUNTIME_IR_MAX_CONTENT_BYTES,
} from './workflow-compiler.constant.ts';
import {
  RuntimeIr,
  WorkflowInputSchema,
  type CompileProjectDraftOutputType,
  type RuntimeInputSourceType,
  type WorkflowCompileResult,
  type WorkflowInputSchemaType,
  type ValidatedWorkflow,
  type WorkflowSourceValidationResult,
} from './workflow-compiler.model.ts';
import type { NodeDefinitionType } from '../node-catalog/node-definition.model.ts';
import { WorkflowCompilerRepo } from './workflow-compiler.repo.ts';

@Injectable()
export class WorkflowCompilerService {
  constructor(
    @Inject(WorkflowCompilerRepo) private readonly workflowCompilerRepo: WorkflowCompilerRepo,
    @Inject(ProjectAccessPolicy) private readonly projectAccessPolicy: ProjectAccessPolicy,
  ) {}

  // The Runtime IR is the plaintext workflow, so only the project owner (or a user with
  // unrestricted project access) may compile a draft (DEF-005 / DEF-041).
  async compileProjectDraft({
    projectId,
    userId,
    scopes,
  }: {
    projectId: string;
    userId: string;
    scopes: ActivePermissionScope[];
  }): Promise<CompileProjectDraftOutputType> {
    const access = await this.projectAccessPolicy.resolveReadAccess(userId, scopes);
    if (!access) {
      throw ProjectNotFoundException;
    }

    const draft = await this.workflowCompilerRepo.getProjectDraft({ projectId, access });
    if (!draft) {
      throw ProjectNotFoundException;
    }

    const parsedGraph = EditorGraph.safeParse(draft.editorGraph);
    const nodeTypes = parsedGraph.success
      ? [...new Set(parsedGraph.data.nodes.map(({ type }) => type))]
      : [];
    const storedDefinitions = await this.workflowCompilerRepo.getActiveNodeDefinitions(nodeTypes);
    const definitions = storedDefinitions.map(({ NodeDefinitionCapability, ...definition }) => ({
      ...definition,
      capabilities: NodeDefinitionCapability.map(({ Capability }) => Capability.code),
    }));

    const result = this.compileWorkflow(draft.editorGraph, draft.inputSchema, definitions);
    return result.success
      ? { ...result, sourceDraftVersion: draft.version }
      : { ...result, sourceDraftVersion: draft.version, runtimeIr: null };
  }

  compileWorkflow(
    editorGraph: unknown,
    inputSchema: unknown,
    nodeDefinitions: unknown,
  ): WorkflowCompileResult {
    const validated = this.validateWorkflow(editorGraph, inputSchema, nodeDefinitions);
    if (!validated.success) {
      return { success: false, validation: validated.validation };
    }

    const compiled = this.compileValidatedWorkflow(validated);
    const validation = buildValidationOutput({
      errors: compiled.validation.errors,
      warnings: [...validated.validation.warnings, ...compiled.validation.warnings],
    });
    validation.truncated ||= validated.validation.truncated || compiled.validation.truncated;
    return { ...compiled, validation };
  }

  validateWorkflow(
    editorGraph: unknown,
    inputSchema: unknown,
    nodeDefinitions: unknown,
  ): WorkflowSourceValidationResult {
    const parsedGraph = EditorGraph.safeParse(editorGraph);
    const parsedInputSchema = WorkflowInputSchema.safeParse(inputSchema);
    const contractErrors = [
      ...(parsedGraph.success ? [] : buildEditorGraphContractErrors(parsedGraph.error.issues)),
      ...(parsedInputSchema.success
        ? []
        : parsedInputSchema.error.issues.map(({ path }) =>
            this.inputSchemaDiagnostic(
              path.map((segment) =>
                typeof segment === 'string' || typeof segment === 'number'
                  ? segment
                  : String(segment),
              ),
            ),
          )),
    ];
    if (!parsedGraph.success || !parsedInputSchema.success) {
      return { success: false, validation: buildValidationOutput({ errors: contractErrors }) };
    }

    // Definitions are system-owned input. A malformed or duplicate frozen manifest is an internal
    // defect and must fail loudly instead of being represented as publisher-authored diagnostics.
    const definitions = NodeDefinitionCatalogContract.parse(nodeDefinitions);
    const graph = parsedGraph.data;
    const topologyErrors = validateEditorGraphTopology(graph);
    if (hasGraphLimitError(topologyErrors)) {
      return { success: false, validation: buildValidationOutput({ errors: topologyErrors }) };
    }

    const validationDefinitions = definitions.map(
      ({ type, configSchema, inputSchema, outputSchema, outputPorts, editorHints }) =>
        WorkflowNodeDefinition.parse({
          type,
          configSchema,
          inputSchema,
          outputSchema,
          outputPorts,
          editorHints,
        }),
    );
    const catalogErrors = validateEditorGraphCatalog(
      graph,
      validationDefinitions,
      parsedInputSchema.data,
    );
    const validation = buildValidationOutput({ errors: [...topologyErrors, ...catalogErrors] });
    if (validation.errors.length > 0) {
      return { success: false, validation };
    }

    return { success: true, graph, inputSchema: parsedInputSchema.data, definitions, validation };
  }

  compileValidatedWorkflow({
    graph,
    inputSchema,
    definitions,
  }: ValidatedWorkflow): WorkflowCompileResult {
    const parsed = RuntimeIr.safeParse(this.buildRuntimeIr(graph, inputSchema, definitions));
    if (!parsed.success) {
      return {
        success: false,
        validation: buildValidationOutput({
          errors: [
            this.diagnostic(WorkflowValidationDiagnosticCode.RUNTIME_IR_CONTRACT_INVALID, []),
          ],
        }),
      };
    }

    const runtimeIr = parsed.data;
    const serialized = JSON.stringify(runtimeIr);
    if (Buffer.byteLength(serialized, 'utf8') > RUNTIME_IR_MAX_CONTENT_BYTES) {
      return {
        success: false,
        validation: buildValidationOutput({
          errors: [
            this.diagnostic(WorkflowValidationDiagnosticCode.RUNTIME_IR_PAYLOAD_TOO_LARGE, []),
          ],
        }),
      };
    }

    return { success: true, runtimeIr, validation: buildValidationOutput({ errors: [] }) };
  }

  private buildRuntimeIr(
    graph: EditorGraphType,
    inputSchema: WorkflowInputSchemaType,
    definitions: NodeDefinitionType[],
  ) {
    const definitionByType = new Map(
      definitions.map((definition) => [definition.type, definition]),
    );
    const requiredCapabilities: string[] = [];
    const seenCapabilities = new Set<string>();

    const nodes = graph.nodes.map((node) => {
      const definition = definitionByType.get(node.type);
      if (!definition) {
        throw new Error('Validated workflow references an unavailable node definition');
      }
      for (const capability of definition.capabilities) {
        if (seenCapabilities.has(capability)) continue;
        seenCapabilities.add(capability);
        requiredCapabilities.push(capability);
      }
      const messages = {
        ...(node.messages?.success ? { success: node.messages.success } : {}),
        ...(node.messages?.failure ? { failure: node.messages.failure } : {}),
      };
      return {
        id: node.id,
        type: node.type,
        runtimeHandler: definition.runtimeHandler,
        config: node.config,
        inputs: Object.fromEntries(
          Object.entries(node.bindings).map(([field, rawBinding]) => [
            field,
            this.compileBinding(EditorGraphBinding.parse(rawBinding)),
          ]),
        ),
        timeoutMs: node.timeoutMs ?? definition.defaultTimeoutMs,
        ...((node.postDelayMs ?? 0) > 0 ? { postDelayMs: node.postDelayMs } : {}),
        ...(Object.keys(messages).length > 0 ? { messages } : {}),
        retryPolicy: {
          maxAttempts: node.retryPolicy?.maxAttempts ?? WORKFLOW_NODE_DEFAULT_MAX_ATTEMPTS,
          delayMs: node.retryPolicy?.delayMs ?? WORKFLOW_NODE_DEFAULT_RETRY_DELAY_MS,
        },
        errorPolicy: node.errorPolicy,
      };
    });

    return {
      formatVersion: RUNTIME_IR_FORMAT_VERSION,
      minimumRuntimeVersion: this.highestMinimumRuntimeVersion(definitions, graph),
      metadata: { sourceGraphSchemaVersion: graph.schemaVersion },
      entryNodeId: graph.entryNodeId,
      inputSchema,
      nodes,
      edges: graph.edges,
      requiredCapabilities,
    };
  }

  private compileBinding(binding: EditorGraphBindingType): RuntimeInputSourceType {
    switch (binding.kind) {
      case WorkflowBindingKind.LITERAL:
        return { source: binding.kind, value: binding.value };
      case WorkflowBindingKind.WORKFLOW_INPUT:
        return { source: binding.kind, inputName: binding.inputName };
      case WorkflowBindingKind.NODE_OUTPUT:
        return { source: binding.kind, nodeId: binding.nodeId, field: binding.field };
      case WorkflowBindingKind.FLOW_VARIABLE:
      case WorkflowBindingKind.GLOBAL_VARIABLE:
        return { source: binding.kind, name: binding.name };
    }
  }

  private highestMinimumRuntimeVersion(
    definitions: NodeDefinitionType[],
    graph: EditorGraphType,
  ): string {
    const versions = new Map(
      definitions.map(({ type, minimumRuntimeVersion }) => [type, minimumRuntimeVersion]),
    );
    return graph.nodes.reduce(
      (highest, { type, bindings, postDelayMs, messages }) => {
        const candidate = versions.get(type);
        if (!candidate)
          throw new Error('Validated workflow references an unavailable node version');
        let required = candidate;
        if (
          (postDelayMs ?? 0) > 0 &&
          this.compareVersions(required, RUNTIME_IR_POST_DELAY_MINIMUM_VERSION) < 0
        ) {
          required = RUNTIME_IR_POST_DELAY_MINIMUM_VERSION;
        }
        if (
          (messages?.success || messages?.failure) &&
          this.compareVersions(required, RUNTIME_IR_PUBLISHER_MESSAGES_MINIMUM_VERSION) < 0
        ) {
          required = RUNTIME_IR_PUBLISHER_MESSAGES_MINIMUM_VERSION;
        }
        if (
          DYNAMIC_TARGETING_NODE_TYPES.has(type) &&
          Object.values(bindings).some(
            (binding) => EditorGraphBinding.parse(binding).kind !== WorkflowBindingKind.LITERAL,
          ) &&
          this.compareVersions(required, RUNTIME_IR_DYNAMIC_TARGETING_MINIMUM_VERSION) < 0
        ) {
          required = RUNTIME_IR_DYNAMIC_TARGETING_MINIMUM_VERSION;
        }
        return this.compareVersions(required, highest) > 0 ? required : highest;
      },
      editorGraphHasCycle(graph) ? RUNTIME_IR_CONTROLLED_LOOP_MINIMUM_VERSION : '0.0.0',
    );
  }

  private compareVersions(left: string, right: string): number {
    const leftParts = left.split('.').map(Number);
    const rightParts = right.split('.').map(Number);
    for (let index = 0; index < 3; index++) {
      const difference = leftParts[index] - rightParts[index];
      if (difference !== 0) return difference;
    }
    return 0;
  }

  private inputSchemaDiagnostic(path: Array<string | number>): WorkflowValidationDiagnosticType {
    return this.diagnostic(WorkflowValidationDiagnosticCode.WORKFLOW_INPUT_SCHEMA_INVALID, [
      'inputSchema',
      ...path,
    ]);
  }

  private diagnostic(
    code: keyof typeof WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES,
    path: Array<string | number>,
  ): WorkflowValidationDiagnosticType {
    return { code, message: WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES[code], path };
  }
}

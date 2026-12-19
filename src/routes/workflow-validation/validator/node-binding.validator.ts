import { SWITCH_TYPE, switchOperatorRequiresOperand, switchRules } from './switch.validator.ts';
import {
  WorkflowBindingKind,
  WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES,
} from '../../../shared/constants/workflow-validation.constant.ts';
import type {
  EditorGraphType,
  WorkflowNodeDefinitionType,
  WorkflowValidationDiagnosticType,
} from '../workflow-validation.model.ts';
import { EditorGraphBinding } from '../workflow-validation.model.ts';
import { isNodeFieldValueValid } from './node-config.validator.ts';
import {
  SetVariableBindingKindsContract,
  SwitchDynamicInputsContract,
} from '../../node-catalog/node-definition.model.ts';
import {
  ANDROID_FIND_ITEM_TYPE,
  SwitchOperator,
  CALL_API_TYPE,
  SAVE_REPORT_TYPE,
  SET_VARIABLE_TYPE,
} from '../../node-catalog/node-catalog.constant.ts';
import { isFindItemInputValid } from '../../node-catalog/find-item.model.ts';
import {
  CallApiConfigContract,
  callApiInputs,
  callApiAcceptsType,
  isCallApiValueValid,
  callApiResponseOutputs,
} from '../../node-catalog/call-api.model.ts';
import {
  SaveReportConfigContract,
  saveReportInputs,
  saveReportAcceptsType,
  isSaveReportValueValid,
} from '../../node-catalog/save-report.model.ts';
import {
  SetVariableConfigContract,
  setVariableInputs,
  setVariableAcceptsType,
  isSetVariableValueValid,
} from '../../node-catalog/set-variable.model.ts';

type InputSchema = NonNullable<WorkflowNodeDefinitionType['inputSchema']>;
type WorkflowBindingKindValue = (typeof WorkflowBindingKind)[keyof typeof WorkflowBindingKind];

function declaredBindingKinds(input: unknown): WorkflowBindingKindValue[] {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return [];
  const result = SetVariableBindingKindsContract.safeParse(
    (input as Record<string, unknown>).bindingKinds,
  );
  return result.success ? (Object.keys(result.data) as WorkflowBindingKindValue[]) : [];
}

function switchValueType(type: unknown): unknown {
  return type === 'integer' || type === 'number' ? 'number' : type;
}

export function validateNodeBindings(
  graph: EditorGraphType,
  definitions: Map<string, WorkflowNodeDefinitionType>,
  workflowInputSchema?: InputSchema,
): WorkflowValidationDiagnosticType[] {
  const diagnostics: WorkflowValidationDiagnosticType[] = [];
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const responseOutputs = new Map<string, Map<string, string>>();
  const edges = new Map<string, EditorGraphType['edges']>();
  for (const edge of graph.edges) {
    if (!nodes.has(edge.sourceNodeId) || !nodes.has(edge.targetNodeId)) continue;
    const outgoing = edges.get(edge.sourceNodeId) ?? [];
    outgoing.push(edge);
    edges.set(edge.sourceNodeId, outgoing);
  }
  const bypasses = new Map<string, Set<string>>();
  function reachableWithoutSuccess(producer: string): Set<string> {
    const cached = bypasses.get(producer);
    if (cached) return cached;
    const seen = new Set([graph.entryNodeId]);
    const pending = [graph.entryNodeId];
    for (const current of pending) {
      for (const edge of edges.get(current) ?? []) {
        if (current === producer && edge.sourcePort === 'success') continue;
        if (seen.has(edge.targetNodeId)) continue;
        seen.add(edge.targetNodeId);
        pending.push(edge.targetNodeId);
      }
    }
    bypasses.set(producer, seen);
    return seen;
  }

  graph.nodes.forEach((node, index) => {
    const definition = definitions.get(node.type);
    if (!definition) return;
    const targeting = definition.editorHints?.targeting;
    const mode = targeting?.modes.find(({ mode }) => mode === node.config.targetMode);
    if (targeting && !mode) return;
    const isFind = node.type === ANDROID_FIND_ITEM_TYPE;
    const isCall = node.type === CALL_API_TYPE;
    const isReport = node.type === SAVE_REPORT_TYPE;
    const isSet = node.type === SET_VARIABLE_TYPE;
    const variableConfig = isSet ? SetVariableConfigContract.safeParse(node.config) : undefined;
    if (variableConfig && !variableConfig.success) return;
    const reportConfig = isReport ? SaveReportConfigContract.safeParse(node.config) : undefined;
    if (reportConfig && !reportConfig.success) return;
    const requestConfig = isCall ? CallApiConfigContract.safeParse(node.config) : undefined;
    if (requestConfig && !requestConfig.success) return;
    const requestInputs = requestConfig?.success ? callApiInputs(requestConfig.data) : undefined;
    const inputSchema = requestInputs
      ? {
          type: 'object' as const,
          additionalProperties: false as const,
          properties: Object.fromEntries(
            [...requestInputs.keys()].map((key) => [key, { type: 'string' }]),
          ),
          required: [...requestInputs.keys()],
        }
      : reportConfig?.success
        ? saveReportInputs(reportConfig.data)
        : variableConfig?.success
          ? setVariableInputs(variableConfig.data)
          : (mode?.bindingSchema ?? definition.inputSchema);
    const isWait = node.type === 'flow.wait_variable';
    const isSwitch = node.type === SWITCH_TYPE;
    const rules = isSwitch ? switchRules(node) : undefined;
    if (isSwitch && !rules) return;
    const switchDynamicInputs = isSwitch
      ? SwitchDynamicInputsContract.safeParse(definition.inputSchema?.dynamicInputs)
      : undefined;
    const switchFields = new Set([
      'value',
      ...[...(rules ?? [])]
        .filter(([, operator]) => switchOperatorRequiresOperand(operator))
        .map(([id]) => id),
    ]);
    const types = new Map<string, unknown>();
    const reported = new Set<string>();
    const report = (field: string) => {
      if (reported.has(field)) return;
      reported.add(field);
      diagnostics.push({
        code: 'NODE_VALUE_BINDING_INVALID',
        message: WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES.NODE_VALUE_BINDING_INVALID,
        nodeId: node.id,
        path: ['nodes', index, 'bindings', field],
      });
    };
    if (!isWait && !isSwitch && !targeting) {
      for (const field of inputSchema?.required ?? []) {
        if (!Object.hasOwn(node.bindings, field)) report(field);
      }
    }
    if (isSwitch)
      for (const field of switchFields) {
        if (!Object.hasOwn(node.bindings, field)) report(field);
      }
    for (const [field, raw] of Object.entries(node.bindings)) {
      if (isWait) {
        report(field);
        continue;
      }
      const parsed = EditorGraphBinding.safeParse(raw);
      const input = Object.hasOwn(inputSchema?.properties ?? {}, field)
        ? inputSchema?.properties[field]
        : undefined;
      // The mode pass already owns missing/extra fields and literal errors.
      if (
        targeting &&
        (!input ||
          raw === null ||
          typeof raw !== 'object' ||
          Array.isArray(raw) ||
          raw.kind === WorkflowBindingKind.LITERAL)
      )
        continue;
      const allowedBindingKinds = isSet
        ? declaredBindingKinds(definition.inputSchema?.properties.value)
        : isSwitch
          ? field === 'value'
            ? declaredBindingKinds(input)
            : switchDynamicInputs?.success
              ? (Object.keys(
                  switchDynamicInputs.data.ruleOperand.bindingKinds,
                ) as WorkflowBindingKindValue[])
              : []
          : definition.editorHints.bindingKinds;
      if (
        !parsed.success ||
        (parsed.success && !allowedBindingKinds?.includes(parsed.data.kind)) ||
        (isSwitch ? !switchFields.has(field) : !input)
      ) {
        report(field);
        continue;
      }
      if (parsed.data.kind === WorkflowBindingKind.LITERAL) {
        if (
          !isSet &&
          !isSwitch &&
          !isCall &&
          !isReport &&
          input &&
          !isNodeFieldValueValid(parsed.data.value, input)
        ) {
          report(field);
        }
        if (isFind && !isFindItemInputValid(parsed.data.value)) report(field);
        if (isCall && !isCallApiValueValid(parsed.data.value, requestInputs!.get(field)!.location))
          report(field);
        if (isReport && !isSaveReportValueValid(parsed.data.value, input?.type)) report(field);
        if (isSet && !isSetVariableValueValid(parsed.data.value, input?.type)) report(field);
        if (isSwitch) {
          types.set(field, typeof parsed.data.value);
        }
        continue;
      }
      if (parsed.data.kind === WorkflowBindingKind.WORKFLOW_INPUT) {
        if (!workflowInputSchema) continue;
        const workflowInput = workflowInputSchema.properties[parsed.data.inputName];
        const requiredInput = workflowInputSchema.required.includes(parsed.data.inputName);
        const requiredDestination = inputSchema?.required.includes(field) ?? false;
        if (
          !workflowInput ||
          (isCall
            ? !callApiAcceptsType(requestInputs!.get(field)!.location, workflowInput.type)
            : isReport
              ? !saveReportAcceptsType(input?.type, workflowInput.type)
              : isSet
                ? !setVariableAcceptsType(input?.type, workflowInput.type)
                : !isSet && !isSwitch && input?.type !== workflowInput.type) ||
          (requiredDestination && !requiredInput)
        ) {
          report(field);
        } else if (isSwitch) {
          types.set(field, switchValueType(workflowInput.type));
        }
        continue;
      }
      if (parsed.data.kind !== WorkflowBindingKind.NODE_OUTPUT) continue;
      const { nodeId, field: outputField } = parsed.data;
      const producer = nodes.get(nodeId);
      const output = producer && definitions.get(producer.type)?.outputSchema;
      if (producer?.type === CALL_API_TYPE && !responseOutputs.has(nodeId))
        responseOutputs.set(nodeId, callApiResponseOutputs(producer.config));
      const outputType =
        (output?.required.includes(outputField) && output.properties[outputField]?.type) ||
        responseOutputs.get(nodeId)?.get(outputField);
      if (
        !outputType ||
        (isCall
          ? !callApiAcceptsType(requestInputs!.get(field)!.location, outputType)
          : isReport
            ? !saveReportAcceptsType(input?.type, outputType)
            : isSet
              ? !setVariableAcceptsType(input?.type, outputType)
              : !isSet && !isSwitch && input?.type !== outputType) ||
        nodeId === node.id ||
        reachableWithoutSuccess(nodeId).has(node.id)
      ) {
        report(field);
      } else if (isSwitch) {
        types.set(field, switchValueType(outputType));
      }
    }
    const left = types.get('value');
    for (const [id, operator] of rules ?? []) {
      const right = types.get(id);
      if (operator === SwitchOperator.IS_EMPTY || operator === SwitchOperator.IS_NOT_EMPTY) {
        if (left && left !== 'string') report('value');
      } else if (operator === SwitchOperator.IS_TRUE || operator === SwitchOperator.IS_FALSE) {
        if (left && left !== 'boolean') report('value');
      } else if (operator === SwitchOperator.EQ || operator === SwitchOperator.NE) {
        if (left && right && left !== right) report(id);
      } else if (
        operator === SwitchOperator.CONTAINS ||
        operator === SwitchOperator.NOT_CONTAINS ||
        operator === SwitchOperator.STARTS_WITH ||
        operator === SwitchOperator.ENDS_WITH
      ) {
        if (left && left !== 'string') report('value');
        if (right && right !== 'string') report(id);
      } else {
        if (left && left !== 'number') report('value');
        if (right && right !== 'number') report(id);
      }
    }
  });
  return diagnostics;
}

import {
  applyEdits,
  getNodeValue,
  modify,
  parseTree,
  printParseErrorCode,
  type Node as JsonNode,
  type ParseError,
} from 'jsonc-parser';

export type JsonPathSegment = string | number;
export type JsonPath = JsonPathSegment[];
export type JsonNormalizationRule = {
  path: JsonPath;
  replacement: unknown;
};

function assertValidJson(text: string): JsonNode {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, {
    allowTrailingComma: false,
    disallowComments: true,
    allowEmptyContent: false,
  });
  if (!root || errors.length > 0) {
    const error = errors[0];
    throw new SyntaxError(
      error
        ? `Invalid JSON at offset ${error.offset}: ${printParseErrorCode(error.error)}`
        : 'Invalid or empty JSON document',
    );
  }

  validateNode(root, text);
  return root;
}

function validateNode(node: JsonNode, text: string): void {
  if (node.type === 'number') {
    const token = text.slice(node.offset, node.offset + node.length);
    const value = Number(token);
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(
        `JSON number at offset ${node.offset} is not a safe integer`,
      );
    }
  }

  if (node.type === 'object') {
    const keys = new Set<string>();
    for (const property of node.children ?? []) {
      const keyNode = property.children?.[0];
      if (!keyNode || keyNode.type !== 'string') {
        throw new SyntaxError(
          `Invalid object key at offset ${property.offset}`,
        );
      }
      const key = String(keyNode.value);
      if (keys.has(key)) {
        throw new SyntaxError(`Duplicate JSON object key "${key}"`);
      }
      keys.add(key);
      for (const child of property.children?.slice(1) ?? []) {
        validateNode(child, text);
      }
    }
    return;
  }

  for (const child of node.children ?? []) validateNode(child, text);
}

export function parseStrictJson(text: string): unknown {
  return getNodeValue(assertValidJson(text));
}

export function traverseJsonTree(
  root: JsonNode,
  visit: (node: JsonNode, path: JsonPath) => void,
  path: JsonPath = [],
): void {
  visit(root, path);
  if (root.type === 'object') {
    for (const property of root.children ?? []) {
      const key = property.children?.[0];
      const value = property.children?.[1];
      if (key && value) {
        traverseJsonTree(value, visit, [...path, String(key.value)]);
      }
    }
  } else if (root.type === 'array') {
    for (const [index, child] of (root.children ?? []).entries()) {
      traverseJsonTree(child, visit, [...path, index]);
    }
  }
}

export function findJsonTreeNodes(root: JsonNode, path: JsonPath): JsonNode[] {
  const matches: JsonNode[] = [];
  traverseJsonTree(root, (_node, nodePath) => {
    if (
      nodePath.length === path.length &&
      nodePath.every((part, index) => part === path[index])
    ) {
      matches.push(_node);
    }
  });
  return matches;
}

export function readJsonPath(value: unknown, path: JsonPath): unknown {
  let current = value;
  for (const segment of path) {
    if (Array.isArray(current) && typeof segment === 'number') {
      if (!(segment in current)) return undefined;
      current = current[segment];
    } else if (
      current !== null &&
      typeof current === 'object' &&
      typeof segment === 'string'
    ) {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return undefined;
      }
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

export function modifyJsonPath(
  text: string,
  path: JsonPath,
  value: unknown,
): string {
  assertValidJson(text);
  const updated = applyEdits(
    text,
    modify(text, path, value, {
      formattingOptions: { insertSpaces: false, eol: '\n' },
    }),
  );
  assertValidJson(updated);
  return updated;
}

export function normalizeJson(
  text: string,
  rules: JsonNormalizationRule[] = [],
): unknown {
  let parsed = parseStrictJson(text);
  for (const rule of rules) {
    const normalizedText = modifyJsonPath(
      JSON.stringify(parsed),
      rule.path,
      rule.replacement,
    );
    parsed = parseStrictJson(normalizedText);
  }
  return sortObjectKeys(parsed);
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObjectKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, child]) => [key, sortObjectKeys(child)]),
    );
  }
  return value;
}

export function canonicalJson(
  text: string,
  rules: JsonNormalizationRule[] = [],
): string {
  return JSON.stringify(normalizeJson(text, rules));
}

export function jsonStructurallyEqual(
  left: string,
  right: string,
  rules: JsonNormalizationRule[] = [],
): boolean {
  return canonicalJson(left, rules) === canonicalJson(right, rules);
}

export interface QuorumResponse<T> {
  endpointId: string;
  role: 'primary' | 'validator';
  value: T;
}

export interface QuorumDecision<T> {
  accepted: boolean;
  primary?: T;
  agreeingProviders: number;
}

export function verifyQuorum<T>(
  responses: QuorumResponse<T>[],
  quorum: number,
  equals: (left: T, right: T) => boolean,
): QuorumDecision<T> {
  const primaryResponses = responses.filter(
    (response) => response.role === 'primary',
  );
  const endpointIds = new Set(responses.map((response) => response.endpointId));
  if (
    primaryResponses.length !== 1 ||
    endpointIds.size !== responses.length ||
    !Number.isSafeInteger(quorum) ||
    quorum < 1
  ) {
    return { accepted: false, agreeingProviders: 0 };
  }
  const primary = primaryResponses[0];
  const agreeingProviders = responses.filter((response) =>
    equals(primary.value, response.value),
  ).length;
  return {
    accepted: agreeingProviders >= quorum,
    primary: primary.value,
    agreeingProviders,
  };
}

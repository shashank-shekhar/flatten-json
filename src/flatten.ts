import { createScanner, ScanError, SyntaxKind } from 'jsonc-parser';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type FlattenedJson = Record<string, JsonPrimitive>;

function isPlainObject(value: unknown): value is { [key: string]: JsonValue } {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface RepairedJson {
	/** Strict JSON text equivalent to the (possibly partial) input. */
	text: string;
	/** Brackets added around the whole input because it was a bare object body (`"a": 1, "b": 2`) or a bare list of values (`1, 2`). */
	wrapper?: 'object' | 'array';
	/** Offset in the input of the first token kept — leading closers/commas belonging to text before a selection are skipped. */
	contentOffset: number;
}

interface Token {
	kind: SyntaxKind;
	text: string;
	offset: number;
	/** A literal/number cut off mid-token (`tru`, `1.`); only meaningful as the input's very last token. */
	truncated: boolean;
}

type Opener = SyntaxKind.OpenBraceToken | SyntaxKind.OpenBracketToken;

function closerOf(opener: Opener): Token {
	return opener === SyntaxKind.OpenBraceToken
		? { kind: SyntaxKind.CloseBraceToken, text: '}', offset: -1, truncated: false }
		: { kind: SyntaxKind.CloseBracketToken, text: ']', offset: -1, truncated: false };
}

// Drop whatever is left incomplete at the end of the current container: a single trailing comma, a
// property key with no value (`"a"` / `"a":`). Never pops past the container's own opener.
function trimDangling(tokens: Token[], container: Opener | undefined): void {
	for (;;) {
		const last = tokens.at(-1);
		if (!last) {
			return;
		}
		if (last.kind === SyntaxKind.CommaToken) {
			if (tokens.at(-2)?.kind === SyntaxKind.CommaToken) {
				return; // `1,,` is a genuine error, not a trailing comma — leave it for the parser to reject.
			}
			tokens.pop();
		} else if (last.kind === SyntaxKind.ColonToken) {
			tokens.pop();
			if (tokens.at(-1)?.kind === SyntaxKind.StringLiteral) {
				tokens.pop();
			}
		} else if (
			last.kind === SyntaxKind.StringLiteral &&
			container === SyntaxKind.OpenBraceToken &&
			(tokens.at(-2)?.kind === SyntaxKind.OpenBraceToken || tokens.at(-2)?.kind === SyntaxKind.CommaToken)
		) {
			tokens.pop();
		} else {
			return;
		}
	}
}

function closeInnermost(tokens: Token[], stack: Opener[]): void {
	const opener = stack.pop()!;
	trimDangling(tokens, opener);
	tokens.push(closerOf(opener));
}

/**
 * Turn a possibly partial JSON(C) fragment — typically an editor selection — into strict JSON:
 * comments and trailing commas are dropped, unterminated strings and unclosed `{`/`[` are closed
 * with the matching bracket, an incomplete trailing property is discarded, and a bare object body
 * or list of values is wrapped in `{ }` / `[ ]`. Closers for containers opened before the fragment
 * are ignored, unless the fragment continues past them into a sibling, which is ambiguous and throws.
 */
export function repairJson(rawText: string): RepairedJson {
	const scanner = createScanner(rawText, true);
	const tokens: Token[] = [];
	const stack: Opener[] = [];
	let closedOutside = false;
	let topLevelColon = false;
	let topLevelValues = 0;

	for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
		const offset = scanner.getTokenOffset();
		const raw = rawText.substring(offset, offset + scanner.getTokenLength());
		const error = scanner.getTokenError();

		if (kind === SyntaxKind.CloseBraceToken || kind === SyntaxKind.CloseBracketToken) {
			const opener = kind === SyntaxKind.CloseBraceToken ? SyntaxKind.OpenBraceToken : SyntaxKind.OpenBracketToken;
			const depth = stack.lastIndexOf(opener);
			if (depth !== -1) {
				// Also closes any inner containers left open (`[1, {"a": 2]`).
				while (stack.length > depth) {
					closeInnermost(tokens, stack);
				}
				continue;
			}
			// Closes a container opened before the fragment began; close everything open inside it.
			while (stack.length > 0) {
				closeInnermost(tokens, stack);
			}
			closedOutside ||= tokens.length > 0;
			continue;
		}
		if (kind === SyntaxKind.CommaToken && (tokens.length === 0 || closedOutside)) {
			continue;
		}
		if (closedOutside) {
			throw new Error('The JSON closes a bracket it never opened and then continues into the next value. Use a single complete section, or include its opening bracket.');
		}

		if (stack.length === 0) {
			if (kind === SyntaxKind.ColonToken) {
				topLevelColon = true;
			} else if (kind !== SyntaxKind.CommaToken) {
				topLevelValues++;
			}
		}
		if (kind === SyntaxKind.OpenBraceToken || kind === SyntaxKind.OpenBracketToken) {
			stack.push(kind);
		}
		// Re-encode unterminated strings (or ones holding raw control characters) from the scanner's
		// decoded value. Bad escapes (`"C:\path"`) are left as-is: the scanner silently drops them, so
		// re-encoding would corrupt the value — let the strict parser reject them instead.
		const text = kind === SyntaxKind.StringLiteral &&
			(error === ScanError.UnexpectedEndOfString || error === ScanError.InvalidCharacter)
			? JSON.stringify(scanner.getTokenValue())
			: raw;
		const truncated = kind === SyntaxKind.Unknown || (kind === SyntaxKind.NumericLiteral && error !== ScanError.None);
		tokens.push({ kind, text, offset, truncated });
	}

	const contentOffset = tokens[0]?.offset ?? rawText.length;
	if (tokens.at(-1)?.truncated) {
		tokens.pop();
		// No closer follows the truncated token, so `stack` is still as it was when it was counted.
		if (stack.length === 0) {
			topLevelValues--;
		}
	}

	// A key/value pair at the top level means the fragment is an object's body; several bare
	// values mean it is a list of array elements.
	let wrapper: RepairedJson['wrapper'];
	if (topLevelColon) {
		wrapper = 'object';
		stack.unshift(SyntaxKind.OpenBraceToken);
		tokens.unshift({ kind: SyntaxKind.OpenBraceToken, text: '{', offset: -1, truncated: false });
	} else if (topLevelValues > 1) {
		wrapper = 'array';
		stack.unshift(SyntaxKind.OpenBracketToken);
		tokens.unshift({ kind: SyntaxKind.OpenBracketToken, text: '[', offset: -1, truncated: false });
	}
	while (stack.length > 0) {
		closeInnermost(tokens, stack);
	}
	trimDangling(tokens, undefined);

	// Join with a space so adjacent tokens never fuse (`1 2` must not become `12`).
	return { text: tokens.map(token => token.text).join(' '), wrapper, contentOffset };
}

export interface ParsedJson extends Omit<RepairedJson, 'text'> {
	value: unknown;
}

/** Parse JSON leniently (see `repairJson`), also reporting how the input had to be wrapped. */
export function parseJsonWithInfo(rawText: string): ParsedJson {
	// Fast path: strict JSON needs no repair (and skips tokenizing large documents).
	let strictError: unknown;
	try {
		const value: unknown = JSON.parse(rawText);
		return { value, contentOffset: Math.max(rawText.search(/[^ \t\n\r]/), 0) };
	} catch (err) {
		strictError = err;
	}
	const { text, ...info } = repairJson(rawText);
	if (text === '') {
		// Only whitespace, comments, or stray commas/closers — nothing to flatten.
		throw new Error('No JSON content found.');
	}
	try {
		return { value: JSON.parse(text), ...info };
	} catch {
		// Not repairable; rethrow the strict parser's error on the original text for a precise message.
		throw strictError;
	}
}

export function parseJson(rawText: string): unknown {
	return parseJsonWithInfo(rawText).value;
}

function walk(value: JsonValue, path: string, separator: string, output: FlattenedJson, firstIndex = 0): void {
	const join = (segment: string) => (path === '' ? segment : `${path}${separator}${segment}`);
	if (Array.isArray(value)) {
		value.forEach((item, index) => walk(item, join(String(firstIndex + index)), separator, output));
		return;
	}
	if (isPlainObject(value)) {
		for (const key of Object.keys(value)) {
			walk(value[key], join(key), separator, output);
		}
		return;
	}
	if (Object.prototype.hasOwnProperty.call(output, path)) {
		throw new Error(`Ambiguous key "${path}": multiple values collide when flattened with separator "${separator}". Choose a different separator.`);
	}
	output[path] = value;
}

/**
 * @param prefix Re-homes every key under an absolute path (e.g. a selection's location in the whole document).
 * @param firstIndex Index of the first element when `parsed` is an array — a run of elements selected out of a larger array.
 */
export function flattenJson(
	parsed: unknown,
	separator: string = ':',
	prefix: (string | number)[] = [],
	firstIndex: number = 0,
): FlattenedJson {
	const isContainer = isPlainObject(parsed) || Array.isArray(parsed);
	if (!isContainer && prefix.length === 0) {
		throw new Error('Top-level JSON value must be an object or array (like dotnet secrets.json).');
	}
	const output: FlattenedJson = {};
	walk(parsed as JsonValue, prefix.map(String).join(separator), separator, output, firstIndex);
	return output;
}

import * as vscode from 'vscode';
import { getLocation } from 'jsonc-parser';
import { flattenJson, parseJsonWithInfo, ParsedJson } from './flatten';

export function activate(context: vscode.ExtensionContext) {
	const disposable = vscode.commands.registerCommand('flatten-json.flatten', () => runFlattenCommand(context));
	context.subscriptions.push(disposable);
}

export function deactivate() {}

const LAST_SOURCE_KEY = 'flatten-json.lastSource';

const SOURCE_OPTIONS: readonly vscode.QuickPickItem[] = [
	{ label: 'Active Document' },
	{ label: 'Active Selection' },
	{ label: 'Clipboard' },
	{ label: 'Pick a File...' },
];

// Show a quick pick whose last-accepted option is remembered and pre-highlighted (so pressing
// Enter repeats it) without reordering the list. Returns undefined if the user dismisses it.
async function pickRemembered<T extends vscode.QuickPickItem>(
	context: vscode.ExtensionContext,
	stateKey: string,
	items: readonly T[],
	idOf: (item: T) => string,
	placeHolder: string,
): Promise<T | undefined> {
	const lastId = context.globalState.get<string>(stateKey);
	const active = items.find(item => idOf(item) === lastId) ?? items[0];

	const quickPick = vscode.window.createQuickPick<T>();
	quickPick.items = items;
	quickPick.placeholder = placeHolder;
	quickPick.activeItems = active ? [active] : [];

	try {
		const picked = await new Promise<T | undefined>(resolve => {
			quickPick.onDidAccept(() => resolve(quickPick.selectedItems[0]));
			quickPick.onDidHide(() => resolve(undefined));
			quickPick.show();
		});
		if (picked) {
			await context.globalState.update(stateKey, idOf(picked));
		}
		return picked;
	} finally {
		quickPick.dispose();
	}
}

async function runFlattenCommand(context: vscode.ExtensionContext): Promise<void> {
	const sourcePick = await pickRemembered(
		context,
		LAST_SOURCE_KEY,
		SOURCE_OPTIONS,
		item => item.label,
		'Select the JSON source to flatten',
	);
	if (!sourcePick) {
		return;
	}
	const source = sourcePick.label;

	const rawText = await getSourceText(source);
	if (rawText === undefined) {
		return;
	}

	let absolute = false;
	if (source === 'Active Selection') {
		const mode = await getSelectionMode(context);
		if (mode === undefined) {
			return;
		}
		absolute = mode === 'absolute';
	}

	const separator = await getSeparator(context);
	if (separator === undefined) {
		return;
	}

	let flattened: ReturnType<typeof flattenJson>;
	try {
		const parsed = parseJsonWithInfo(rawText);
		const { prefix, firstIndex } = absolute ? getSelectionPrefix(parsed) : { prefix: [], firstIndex: 0 };
		flattened = flattenJson(parsed.value, separator, prefix, firstIndex);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		vscode.window.showErrorMessage(`Could not flatten JSON: ${message}`);
		return;
	}

	const content = JSON.stringify(flattened, null, 2);
	const document = await vscode.workspace.openTextDocument({ content, language: 'json' });
	await vscode.window.showTextDocument(document);
}

async function getSourceText(source: string): Promise<string | undefined> {
	switch (source) {
		case 'Active Document': {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				vscode.window.showErrorMessage('No active editor to read JSON from.');
				return undefined;
			}
			return editor.document.getText();
		}
		case 'Active Selection': {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				vscode.window.showErrorMessage('No active editor to read JSON from.');
				return undefined;
			}
			if (editor.selection.isEmpty) {
				vscode.window.showErrorMessage('No text is selected.');
				return undefined;
			}
			return editor.document.getText(editor.selection);
		}
		case 'Clipboard': {
			const text = await vscode.env.clipboard.readText();
			if (text.trim().length === 0) {
				vscode.window.showErrorMessage('Clipboard is empty.');
				return undefined;
			}
			return text;
		}
		case 'Pick a File...': {
			const uris = await vscode.window.showOpenDialog({
				canSelectMany: false,
				filters: { JSON: ['json'] },
				openLabel: 'Select JSON file',
			});
			if (!uris || uris.length === 0) {
				return undefined;
			}
			try {
				const bytes = await vscode.workspace.fs.readFile(uris[0]);
				return new TextDecoder('utf-8').decode(bytes);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				vscode.window.showErrorMessage(`Failed to read file: ${message}`);
				return undefined;
			}
		}
		default:
			return undefined;
	}
}

type SelectionMode = 'asis' | 'absolute';

interface SelectionModeQuickPickItem extends vscode.QuickPickItem {
	readonly mode: SelectionMode;
}

const LAST_SELECTION_MODE_KEY = 'flatten-json.lastSelectionMode';

const SELECTION_MODE_OPTIONS: readonly SelectionModeQuickPickItem[] = [
	{ label: 'Flatten as-is', description: 'Keys relative to the selection', mode: 'asis' },
	{ label: 'Flatten with absolute path', description: 'Prefix keys with the path from the document root', mode: 'absolute' },
];

async function getSelectionMode(context: vscode.ExtensionContext): Promise<SelectionMode | undefined> {
	const picked = await pickRemembered(
		context,
		LAST_SELECTION_MODE_KEY,
		SELECTION_MODE_OPTIONS,
		item => item.mode,
		'Flatten the selection relative to itself or to the whole document?',
	);
	return picked?.mode;
}

// The path of the selected value within the whole document, used to prefix the flattened keys.
function getSelectionPrefix(parsed: ParsedJson): { prefix: (string | number)[]; firstIndex: number } {
	const editor = vscode.window.activeTextEditor;
	if (!editor || editor.selection.isEmpty) {
		return { prefix: [], firstIndex: 0 };
	}
	// Locate the first token actually kept from the selection, skipping leading whitespace,
	// comments, and stray closers/commas that belong to the preceding value.
	const startOffset = editor.document.offsetAt(editor.selection.start) + parsed.contentOffset;
	const location = getLocation(editor.document.getText(), startOffset);
	// A lone property name (`"Level"`) parses as a string; don't emit it as a value at the parent path.
	if (location.isAtPropertyKey && parsed.wrapper !== 'object' && typeof parsed.value === 'string') {
		throw new Error('The selection is a property name, not a value. Include the property\'s value in the selection.');
	}
	// When the selection begins on a property key, its path points at that property — the
	// container that owns the selected keys is one level up.
	const path = location.isAtPropertyKey ? location.path.slice(0, -1) : location.path;
	// A run of array elements points at its first element; re-home it under the array itself,
	// keeping the elements' original indices.
	const last = path.at(-1);
	if (parsed.wrapper === 'array' && typeof last === 'number') {
		return { prefix: path.slice(0, -1), firstIndex: last };
	}
	return { prefix: path, firstIndex: 0 };
}

interface SeparatorQuickPickItem extends vscode.QuickPickItem {
	readonly separator: string;
}

const LAST_SEPARATOR_KEY = 'flatten-json.lastSeparator';

const SEPARATOR_OPTIONS: readonly SeparatorQuickPickItem[] = [
	{ label: ':', description: '[Colon]', separator: ':' },
	{ label: '.', description: '[Dot]', separator: '.' },
	{ label: '__', description: '[Double underscore]', separator: '__' },
	{ label: '/', description: '[Slash]', separator: '/' },
	{ label: '_', description: '[Single underscore]', separator: '_' },
	{ label: '-', description: '[Hyphen]', separator: '-' },
];

async function getSeparator(context: vscode.ExtensionContext): Promise<string | undefined> {
	const picked = await pickRemembered(
		context,
		LAST_SEPARATOR_KEY,
		SEPARATOR_OPTIONS,
		item => item.separator,
		'Select the key separator',
	);
	return picked?.separator;
}

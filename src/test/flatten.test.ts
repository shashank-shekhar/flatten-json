import * as assert from 'assert';
import { flattenJson, parseJson, parseJsonWithInfo } from '../flatten';

suite('flattenJson', () => {
	test('flattens single-level object', () => {
		assert.deepStrictEqual(flattenJson({ Foo: 'bar' }), { Foo: 'bar' });
	});

	test('flattens nested objects with colon separator', () => {
		assert.deepStrictEqual(
			flattenJson({ Parent: { Child: 'val' } }),
			{ 'Parent:Child': 'val' }
		);
	});

	test('flattens arrays using index-based keys', () => {
		assert.deepStrictEqual(
			flattenJson({ Parent: ['a', 'b'] }),
			{ 'Parent:0': 'a', 'Parent:1': 'b' }
		);
	});

	test('flattens arrays of nested objects', () => {
		assert.deepStrictEqual(
			flattenJson({ A: [{ B: 1 }, { B: 2 }] }),
			{ 'A:0:B': 1, 'A:1:B': 2 }
		);
	});

	test('omits empty object branches', () => {
		assert.deepStrictEqual(flattenJson({ A: {} }), {});
	});

	test('omits empty array branches', () => {
		assert.deepStrictEqual(flattenJson({ A: [] }), {});
	});

	test('leaves index gaps when an empty container is interleaved in an array', () => {
		assert.deepStrictEqual(flattenJson({ A: [{}, 'x'] }), { 'A:1': 'x' });
	});

	test('preserves original leaf types without stringify coercion', () => {
		const result = flattenJson({ S: 'x', N: 1, B: true, Nu: null });
		assert.deepStrictEqual(result, { S: 'x', N: 1, B: true, Nu: null });
		assert.strictEqual(typeof result.N, 'number');
		assert.strictEqual(typeof result.B, 'boolean');
		assert.strictEqual(result.Nu, null);
	});

	test('writes falsy leaves that are not empty containers', () => {
		assert.deepStrictEqual(
			flattenJson({ Zero: 0, False: false, Empty: '' }),
			{ Zero: 0, False: false, Empty: '' }
		);
	});

	test('flattens a top-level array using index keys', () => {
		assert.deepStrictEqual(flattenJson([1, { A: 2 }]), { '0': 1, '1:A': 2 });
	});

	test('offsets top-level array indices by firstIndex under a prefix', () => {
		assert.deepStrictEqual(
			flattenJson([{ A: 1 }, { A: 2 }], ':', ['Items'], 3),
			{ 'Items:3:A': 1, 'Items:4:A': 2 }
		);
	});

	test('firstIndex only applies to the top-level array', () => {
		assert.deepStrictEqual(flattenJson([['x']], ':', [], 2), { '2:0': 'x' });
	});

	test('flattens a primitive to its prefix when one is given', () => {
		assert.deepStrictEqual(flattenJson('v', ':', ['Parent', 'Child']), { 'Parent:Child': 'v' });
	});

	test('throws when top-level value is a primitive', () => {
		assert.throws(() => flattenJson('hello'));
		assert.throws(() => flattenJson(42));
		assert.throws(() => flattenJson(null));
	});

	test('flattens nested objects with a custom separator', () => {
		assert.deepStrictEqual(flattenJson({ Parent: { Child: 'val' } }, '.'), { 'Parent.Child': 'val' });
	});

	test('flattens arrays with a custom separator', () => {
		assert.deepStrictEqual(flattenJson({ Parent: ['a', 'b'] }, '/'), { 'Parent/0': 'a', 'Parent/1': 'b' });
	});

	test('throws when a key already containing the separator collides with a nested path', () => {
		assert.throws(() => flattenJson({ 'A:B': 1, A: { B: 2 } }));
	});

	test('throws when an empty separator causes two distinct paths to collide', () => {
		assert.throws(() => flattenJson({ A: { B: 1 }, AB: 2 }, ''));
	});

	test('prefixes keys with an absolute path', () => {
		assert.deepStrictEqual(
			flattenJson({ Child: 'val' }, ':', ['Parent']),
			{ 'Parent:Child': 'val' }
		);
	});

	test('prefixes with a multi-segment path including array indices', () => {
		assert.deepStrictEqual(
			flattenJson({ K: 2 }, ':', ['Other', 0]),
			{ 'Other:0:K': 2 }
		);
	});

	test('applies the chosen separator to the prefix too', () => {
		assert.deepStrictEqual(
			flattenJson({ Child: { Deep: 1 } }, '.', ['Parent']),
			{ 'Parent.Child.Deep': 1 }
		);
	});

	test('an empty prefix behaves like no prefix', () => {
		assert.deepStrictEqual(flattenJson({ Parent: { Child: 'val' } }, ':', []), { 'Parent:Child': 'val' });
	});
});

suite('parseJson', () => {
	test('parses well-formed JSON as-is', () => {
		assert.deepStrictEqual(parseJson('{"Foo":"bar"}'), { Foo: 'bar' });
	});

	test('wraps and parses an object body missing its surrounding braces', () => {
		assert.deepStrictEqual(
			parseJson('"Foo": "bar", "Baz": { "Qux": 1 }'),
			{ Foo: 'bar', Baz: { Qux: 1 } }
		);
	});

	test('throws the original error when leniency does not fix the input', () => {
		let originalMessage: string | undefined;
		try {
			JSON.parse('{ "A": 1,, }');
		} catch (err) {
			originalMessage = err instanceof Error ? err.message : String(err);
		}
		assert.throws(
			() => parseJson('{ "A": 1,, }'),
			(err: unknown) => err instanceof Error && err.message === originalMessage
		);
	});

	test('tolerates a trailing comma in an object', () => {
		assert.deepStrictEqual(parseJson('{"Foo":"bar",}'), { Foo: 'bar' });
	});

	test('tolerates a trailing comma in an array', () => {
		assert.deepStrictEqual(parseJson('{"A":[1,2,]}'), { A: [1, 2] });
	});

	test('tolerates trailing commas in nested containers with whitespace', () => {
		assert.deepStrictEqual(
			parseJson('{\n\t"A": { "B": 1, },\n}'),
			{ A: { B: 1 } }
		);
	});

	test('tolerates a trailing comma on a braceless object body', () => {
		assert.deepStrictEqual(parseJson('"Foo": "bar",'), { Foo: 'bar' });
	});

	test('keeps commas and brackets that live inside string values', () => {
		assert.deepStrictEqual(parseJson('{"A":"x,]","B":"y,}"}'), { A: 'x,]', B: 'y,}' });
	});

	test('keeps a trailing comma that is part of a string value', () => {
		assert.deepStrictEqual(parseJson('{"A":"say \\"hi\\",",}'), { A: 'say "hi",' });
	});

	test('tolerates line comments alongside a trailing comma', () => {
		assert.deepStrictEqual(
			parseJson('{\n\t"A": 1, // note\n\t"B": 2,\n}'),
			{ A: 1, B: 2 }
		);
	});

	test('tolerates block comments', () => {
		assert.deepStrictEqual(parseJson('{ /* header */ "A": 1 }'), { A: 1 });
	});

	test('does not treat a URL inside a string as a comment', () => {
		assert.deepStrictEqual(parseJson('{ "A": "http://example.com", }'), { A: 'http://example.com' });
	});

	test('throws on genuinely malformed input (double comma)', () => {
		assert.throws(() => parseJson('{ "A": 1,, }'));
	});

	test('tolerates an array element selected with its dangling trailing comma', () => {
		const selection = '      {\n        "name": "item",\n        "index": 0,\n        "active": true,\n      },';
		assert.deepStrictEqual(parseJson(selection), { name: 'item', index: 0, active: true });
	});

	test('closes an unclosed array', () => {
		assert.deepStrictEqual(parseJson('{"A": [1, 2'), { A: [1, 2] });
	});

	test('closes an unclosed array ending in a trailing comma', () => {
		assert.deepStrictEqual(parseJson('{"A": [1, 2,'), { A: [1, 2] });
	});

	test('closes nested open containers with the matching brackets in order', () => {
		assert.deepStrictEqual(
			parseJson('{"A": [{"B": {"C": [1, {"D": 2,'),
			{ A: [{ B: { C: [1, { D: 2 }] } }] }
		);
	});

	test('closes containers inside a braceless object body', () => {
		assert.deepStrictEqual(parseJson('"A": 1,\n"B": [1, {"C": 2'), { A: 1, B: [1, { C: 2 }] });
	});

	test('closes an unterminated string', () => {
		assert.deepStrictEqual(parseJson('{"A": "hel'), { A: 'hel' });
	});

	test('drops a dangling key with no value', () => {
		assert.deepStrictEqual(parseJson('{"A": 1, "B":'), { A: 1 });
		assert.deepStrictEqual(parseJson('{"A": 1, "B"'), { A: 1 });
		assert.deepStrictEqual(parseJson('"A": 1, "B": {"C":'), { A: 1, B: {} });
	});

	test('drops a literal or number cut off mid-token', () => {
		assert.deepStrictEqual(parseJson('{"A": [true, tr'), { A: [true] });
		assert.deepStrictEqual(parseJson('{"A": 1, "B": nul'), { A: 1 });
		assert.deepStrictEqual(parseJson('{"A": [1, 2.'), { A: [1] });
	});

	test('closes inner containers left open when an outer closer arrives', () => {
		assert.deepStrictEqual(parseJson('{"A": [1, {"B": 2]}'), { A: [1, { B: 2 }] });
	});

	test('wraps a bare list of array elements in brackets', () => {
		const result = parseJsonWithInfo('{"A": 1},\n{"A": 2},');
		assert.deepStrictEqual(result.value, [{ A: 1 }, { A: 2 }]);
		assert.strictEqual(result.wrapper, 'array');
	});

	test('wraps a bare list of primitives in brackets', () => {
		assert.deepStrictEqual(parseJson('"a", "b", 3'), ['a', 'b', 3]);
	});

	test('reports an object wrapper for a braceless body and none for complete JSON', () => {
		assert.strictEqual(parseJsonWithInfo('"A": 1').wrapper, 'object');
		assert.strictEqual(parseJsonWithInfo('{"A": 1}').wrapper, undefined);
		assert.strictEqual(parseJsonWithInfo('{"A": 1},').wrapper, undefined);
	});

	test('ignores closers of containers opened before the selection, at the end', () => {
		assert.deepStrictEqual(parseJson('"B": 2\n  }\n}'), { B: 2 });
		assert.deepStrictEqual(parseJson('"A": [1, 2\n}'), { A: [1, 2] });
	});

	test('skips leading closers and commas left over from the previous value', () => {
		const text = '  },\n  {"A": 1}';
		const result = parseJsonWithInfo(text);
		assert.deepStrictEqual(result.value, { A: 1 });
		assert.strictEqual(result.contentOffset, text.indexOf('{'));
	});

	test('reports the offset of the first token past leading whitespace and comments', () => {
		const text = '\n  // note\n  "A": 1';
		assert.strictEqual(parseJsonWithInfo(text).contentOffset, text.indexOf('"A"'));
	});

	test('throws when a selection closes a container and continues into a sibling', () => {
		assert.throws(() => parseJson('"B": 2 }, "C": 3'), /closes a bracket/);
	});

	test('does not fuse adjacent tokens missing a comma', () => {
		assert.throws(() => parseJson('[80\n443]'));
		assert.throws(() => parseJson('{"A": 1 2}'));
	});

	test('rejects a bad escape instead of silently dropping it', () => {
		assert.throws(() => parseJson('{"P": "C:\\path", "Q": "x'));
	});

	test('a cut-off trailing token does not count as a second top-level value', () => {
		const result = parseJsonWithInfo('{"A": 1}, tr');
		assert.deepStrictEqual(result.value, { A: 1 });
		assert.strictEqual(result.wrapper, undefined);
	});

	test('repaired output for valid JSON is unchanged', () => {
		const doc = { A: { B: [1, 'x,]}', null, true, { C: -1.5e3 }] }, 'D:E': '\u00e9\n' };
		assert.deepStrictEqual(parseJson(JSON.stringify(doc, null, 2)), doc);
	});

	test('reports no JSON content for empty, whitespace, or comment-only input', () => {
		for (const text of ['', '  \n\t', '// note\n/* block */', '},\n]']) {
			assert.throws(() => parseJson(text), /No JSON content found/);
		}
	});
});

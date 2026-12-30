const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');

// Use the project dependencies by default, or an isolated npm prefix if supplied.
const root = process.env.THRIFT_DEPS_ROOT || path.resolve(__dirname, '..');
const fromRoot = createRequire(path.join(root, 'package.json'));
const ts = fromRoot('typescript');
const parser = fromRoot('@byte-ferry/parser');

function loadHandlers() {
    const previous = require.extensions['.ts'];
    try {
        require.extensions['.ts'] = (mod, filename) => {
            mod.paths.unshift(path.join(root, 'node_modules'));
            const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
                fileName: filename,
                compilerOptions: {
                    module: ts.ModuleKind.CommonJS,
                    target: ts.ScriptTarget.ES2019,
                    esModuleInterop: true,
                },
            });
            mod._compile(outputText, filename);
        };
        return require('../src/handler.ts');
    } finally {
        if (previous) require.extensions['.ts'] = previous;
        else delete require.extensions['.ts'];
    }
}

const { StructHandler, enumHandler } = loadHandlers();

function format(source) {
    const { body } = parser.parse(source);
    assert.equal(body.length, 1);
    const render = body[0].type === parser.SyntaxType.EnumDefinition ? enumHandler : StructHandler;
    return render(body[0], source).join('\n');
}

// Original issue input, including CRLF and the trailing space after xxx1.
const issue = 'struct Test {\r\n    1: i64 A, // xxx0\r\n    2: string B, // xxx1 \r\n    3: string C, // xxx2\r\n}\r\n';

test('issue #1: each comment occurs once on its own field', () => {
    const output = format(issue);
    const lines = output.split('\n');
    for (const [i, name] of ['A', 'B', 'C'].entries()) {
        const comment = `// xxx${i}`;
        assert.equal(output.split(comment).length - 1, 1, comment);
        assert.match(lines[i + 1], new RegExp(`^    ${i + 1}: ${i === 0 ? 'i64' : 'string'} +${name} *; ${comment}$`));
    }
});

test('issue #1: parsing and formatting a second and third time is byte-stable', () => {
    const first = format(issue);
    const second = format(first);
    assert.equal(second, first);
    assert.equal(format(second), first);
});

test('independent comment lines stay above the field, not on the preceding line', () => {
    const output = format(`struct Notes {
    // 说明A
    1: i64 A; // 行尾A
    // 说明B
    // 补充B
    2: string B; // 行尾B
}`);
    assert.deepEqual(output.split('\n').map(line => line.replace(/ +/g, ' ')), [
        'struct Notes {', ' // 说明A', ' 1: i64 A ; // 行尾A', ' // 说明B',
        ' // 补充B', ' 2: string B ; // 行尾B', '}', '',
    ]);
    assert.equal(format(output), output);
});

test('a single field retains both its tail and a separate comment before the brace', () => {
    const output = format('struct Solo {\n    1: i64 id; // only\n    // end\n}');
    assert.equal(output, 'struct Solo {\n    1: i64   id   ; // only\n    // end\n}\n');
    assert.equal(format(output), output);
});

test('enum member comments survive separators, leading lines and a second pass', () => {
    const output = format(`enum Status {
    // before A
    A = 1, // first
    // before B
    B = 2, // last
}`);
    assert.equal(output, 'enum Status {\n    // before A\n    A  = 1 // first\n    // before B\n    B  = 2 // last\n}');
    assert.equal(format(output), output);
});

test('same-line fields use the nearest member; equal comment text is not deduplicated', () => {
    const output = format('struct Many {\n 1: i64 a; 2: i64 b; // same\n 3: i64 c // same\n}');
    assert.equal(output, 'struct Many {\n    1: i64   a   ;\n    2: i64   b   ; // same\n    3: i64   c   ; // same\n}\n');
    assert.equal(format(output), output);
});

test('ordinary unannotated fields retain their exact existing column alignment', () => {
    const output = format('struct Data {\n    1: i32 id,\n    2: string label,\n}');
    assert.equal(output, 'struct Data {\n    1: i32      id      ;\n    2: string   label   ;\n}\n');
    assert.equal(format(output), output);
});

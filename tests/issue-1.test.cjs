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

// Exercise the registered command, including its file read, dispatch and final join.
// Only the VS Code editor boundary is substituted; each test gets its own module.
function editorFormatter(t) {
    const Module = require('node:module');
    const os = require('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thrift-editor-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const document = { fileName: path.join(dir, 'input.thrift') };
    let command, output;
    const host = {
        commands: {
            registerCommand(name, callback) {
                assert.equal(name, 'ThriftFormat.helloWorld');
                command = callback;
                return { dispose() {} };
            },
        },
        window: { activeTextEditor: {
            document,
            edit(apply) { apply({ replace(_range, text) { output = text; } }); },
        } },
        Position: class {},
        Range: class {},
    };
    const filename = path.resolve(__dirname, '../src/extension.ts');
    const extension = new Module(filename, module);
    extension.filename = filename;
    extension.paths = [path.join(root, 'node_modules'), ...module.paths];
    const realRequire = extension.require.bind(extension);
    extension.require = id => id === 'vscode' ? host : realRequire(id);
    const previous = require.extensions['.ts'];
    try {
        require.extensions['.ts'] = (mod, file) => {
            const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
                fileName: file,
                compilerOptions: {
                    module: ts.ModuleKind.CommonJS,
                    target: ts.ScriptTarget.ES2019,
                    esModuleInterop: true,
                },
            });
            mod._compile(outputText, file);
        };
        require.extensions['.ts'](extension, filename);
    } finally {
        if (previous) require.extensions['.ts'] = previous;
        else delete require.extensions['.ts'];
    }
    extension.exports.activate({ subscriptions: [] });
    return source => {
        fs.writeFileSync(document.fileName, source, 'utf8');
        document.lineCount = source.split('\n').length;
        output = undefined;
        command();
        assert.equal(typeof output, 'string');
        return output;
    };
}

function assertStable(render, first) {
    const second = render(first);
    assert.equal(second, first);
    assert.equal(render(second), first);
}

test('command: a raw const never copies the neighboring struct or its tail', t => {
    const render = editorFormatter(t);
    const a = 'struct A { 1: i32 id; /* tail */ }';
    const b = 'struct B { 1: string label; }';
    for (const [source, hasB, constant] of [
        [`${a} const i32 N = 1`, false, 'const i32 N = 1'],
        [`${a}\nconst i32 N = 1\n${b}`, true, 'const i32 N = 1'],
        [`${a} const i32 N = 1; ${b}`, true, 'const i32 N = 1;'],
    ]) {
        const first = render(source);
        assert.equal(first.split('/* tail */').length - 1, 1);
        assert.deepEqual(first.split('\n').filter(Boolean), [
            'struct A {', '    1: i32   id   ; /* tail */', '}',
            ...(hasB ? ['struct B {', '    1: string   label   ;', '}'] : []),
            constant,
        ]);
        assertStable(render, first);
    }
});

test('command: keep the raw declaration’s docs, annotation, separator and inline comment', t => {
    const render = editorFormatter(t);
    const first = render('struct A { 1: i32 id; /* tail */ }\n// about N\n' +
        'const i32 N = 1 (tag = "a;b"); // N tail\n// about B\nstruct B { 1: string label; }');
    assert.deepEqual(first.split('\n').filter(Boolean), [
        'struct A {', '    1: i32   id   ; /* tail */', '}',
        '// about B', 'struct B {', '    1: string   label   ;', '}',
        '// about N', 'const i32 N = 1 (tag = "a;b"); // N tail',
    ]);
    assertStable(render, first);
});

test('a block comment keeps its blank line and indentation after inserting the field separator', () => {
    const block = '/* first\n\n        second */';
    const first = format(`struct Notes {\n    1: i64 id ${block}\n}`);
    assert.equal(first, `struct Notes {\n    1: i64   id   ; ${block}\n}\n`);
    assertStable(format, first);
});

test('command: comments stay inside empty structs and enums, including at EOF', t => {
    const render = editorFormatter(t);
    for (const [block, next] of [
        ['struct Empty {\n    // keep me\n}', '// doc B\nstruct B { 1: i32 id; }'],
        ['enum Blank {\n    // enum note\n}', '// about N\nconst i32 N = 1;'],
    ]) {
        const comment = block.split('\n')[1].trim();
        const first = render(`${block}\n${next}`);
        assert.equal(first.split(comment).length - 1, 1);
        assert.equal(first.split(block).length - 1, 1);
        assert.equal(first.split(next.split('\n')[0]).length - 1, 1);
        assertStable(render, first);
        const alone = render(block);
        assert.equal(alone.trim(), block);
        assertStable(render, alone);
    }
});

test('command: the next struct keeps its own leading comment but not the previous tail', t => {
    const render = editorFormatter(t);
    const first = render('struct A {\n 1: i32 id; // A尾注\n}\n// 属于B的说明\nstruct B { 1: string label; }');
    assert.deepEqual(first.split('\n').filter(Boolean), [
        'struct A {', '    1: i32   id   ; // A尾注', '}',
        '// 属于B的说明', 'struct B {', '    1: string   label   ;', '}',
    ]);
    assertStable(render, first);
});

test('command: the final const retains a standalone EOF comment', t => {
    const render = editorFormatter(t);
    const source = 'const i32 N = 1;\n// keep this note';
    const first = render(source);
    assert.equal(first.trim(), source);
    assertStable(render, first);
});

test('command: preserve multiple EOF comments and intervening blank lines exactly once', t => {
    const render = editorFormatter(t);
    const source = 'const i32 N = 1; // inline\n\n// keep this note\n\n/* last\n    line */';
    const first = render(source + '\n');
    assert.equal(first.trim(), source);
    assertStable(render, first);
});

test('command: the last method keeps its tail inside the service, not on the next struct', t => {
    const render = editorFormatter(t);
    const first = render('service S {\n    void ping(); // keep service note\n}\nstruct B {\n    1: i32 id;\n}');
    assert.equal(first.split('// keep service note').length - 1, 1);
    assert.deepEqual(first.split('\n').filter(Boolean), [
        'struct B {', '    1: i32   id   ;', '}',
        'service S {', '    void ping(); // keep service note', '}',
    ]);
    assertStable(render, first);
});

test('command: preserve both method tails and the next declaration’s own comment', t => {
    const render = editorFormatter(t);
    const block = '/* last\n\n        line */';
    const first = render(`service S {\n    void ping(); // first\n    void pong(); ${block}\n}\n` +
        '// doc B\nstruct B { 1: i32 id; }');
    assert.equal(first.split(block).length - 1, 1);
    assert.deepEqual(first.split('\n').filter(Boolean), [
        '// doc B', 'struct B {', '    1: i32   id   ;', '}',
        'service S {', '    void ping(); // first', '    void pong(); /* last', '        line */', '}',
    ]);
    assertStable(render, first);
});

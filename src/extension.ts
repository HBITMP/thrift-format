// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
const fs = require('fs');
let thriftParser = require('thrift-parser');
const vscode_1 = require("vscode");
import * as t from '@byte-ferry/parser';
import * as handler from './handler';


// this method is called when your extension is activated
// your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {

	// Use the console to output diagnostic information (console.log) and errors (console.error)
	// This line of code will only be executed once when your extension is activated
	console.log('Congratulations, your extension "ThriftFormat" is now active!');

	// The command has been defined in the package.json file
	// Now provide the implementation of the command with registerCommand
	// The commandId parameter must match the command field in package.json
	let disposable = vscode.commands.registerCommand('ThriftFormat.helloWorld', () => {
		// The code you place here will be executed every time your command is executed
		// Display a message box to the user
		// 获取当前文件路径
		let thriftFilePath = vscode.window.activeTextEditor?.document.fileName
		if (thriftFilePath == null || thriftFilePath == "") {
			vscode.window.showErrorMessage('没有选中thrift文件，格式化失败');
			return
		}
		console.log(thriftFilePath)
		// 读取文件内容
		const thriftFileContent: string = fs.readFileSync(thriftFilePath, 'utf8');
		let contentArr: string[] = new Array()
		// 解析thrift 语法
		const document = t.parse(thriftFileContent);
		// 解析器可能把块内尾注挂到下一声明。按源码顺序格式化，只排除已输出的注释。
		const statements = document.body.slice().sort((a, b) => a.loc.start.index - b.loc.start.index)
		const emitted = new Set<number>()
		const rendered = new Map<t.ThriftStatement, { group: handler.NodeData[], node: handler.NodeData }>()
		const contentData = new handler.ContentData()
		statements.forEach((item, i) => {
			item.comments = item.comments.filter(c => !emitted.has(c.loc.start.index))
			const node = new handler.NodeData()
			let group: handler.NodeData[]
			switch (item.type) {
				case t.SyntaxType.StructDefinition:
					node.ContentArr = handler.StructHandler(item, thriftFileContent, emitted)
					group = contentData.Structs
					break;
				case t.SyntaxType.NamespaceDefinition:
					node.ContentArr = handler.namespaceHandler(item)
					group = contentData.NameSpaces
					break
				case t.SyntaxType.EnumDefinition:
					node.ContentArr = handler.enumHandler(item, thriftFileContent, emitted)
					group = contentData.Enums
					break;
				case t.SyntaxType.IncludeDefinition:
					node.ContentArr = handler.includeHandler(item)
					group = contentData.Includes
					break
				case t.SyntaxType.ServiceDefinition:
					node.ContentArr = handler.ServiceHandler(item, thriftFileContent, emitted)
					group = contentData.Structs
					break;
				default:
					node.ContentArr = originalLines(item, statements[i + 1], thriftFileContent, emitted)
					group = contentData.Others
			}
			rendered.set(item, { group, node })
		})
		console.log(document)
		// 仍按解析器原有的声明顺序分组、拼接。
		document.body.forEach(item => {
			const { group, node } = rendered.get(item)!
			group.push(node)
		})
		contentArr = concatAllData(contentData)
		console.log(contentArr)
		// 拼接所有的类型
		replace(0, vscode_1.window.activeTextEditor.document.lineCount + 1, contentArr.join("\n"))
	});

	context.subscriptions.push(disposable);
}

function originalLines(item: t.ThriftStatement, next: t.ThriftStatement | undefined,
	source: string, emitted: Set<number>): string[] {
	// 保留前置注释及其间的空白，但不能从错挂的注释跨过上一声明的右花括号。
	const start = item.loc.start.index
	const docs = item.comments.filter(c => c.loc.start.index < start)
		.map(({ loc }, i, comments) => {
			const gap = source.slice(loc.end.index, comments[i + 1]?.loc.start.index ?? start)
			return source.slice(loc.start.index, loc.end.index) + (gap.trim() ? "\n" : gap)
		}).join("")
	// 最后一条原文声明一直保留到 EOF，独立注释没有后续 AST 节点可挂载。
	let end = source.length
	if (next) {
		const bodyEnd = 'annotations' in item && item.annotations ? item.annotations.loc.end.index : item.loc.end.index
		const gap = source.slice(bodyEnd, next.loc.start.index)
		const suffix = /^(?:\s*[,;]|[ \t]*(?:\/\*[\s\S]*?\*\/|(?:\/\/|#)[^\r\n]*))*/
		end = bodyEnd + suffix.exec(gap)![0].length
		for (const { loc } of next.comments) {
			if (loc.start.index >= start && loc.start.index < end) emitted.add(loc.start.index)
		}
	}
	return [docs + source.slice(start, end).trim(), ""]
}

function concatAllData(data: handler.ContentData): string[] {
	let contentArr: string[] = new Array()
	data.NameSpaces.forEach(item => {
		contentArr = contentArr.concat(item.ContentArr)
	})
	contentArr.push("")
	data.Includes.forEach(item => {
		contentArr = contentArr.concat(item.ContentArr)
	})
	contentArr.push("")
	data.Enums.forEach(item => {
		contentArr = contentArr.concat(item.ContentArr)
	})
	contentArr.push("")
	data.Structs.forEach(item => {
		contentArr = contentArr.concat(item.ContentArr)
	})
	contentArr.push("")
	data.Services.forEach(item => {
		contentArr = contentArr.concat(item.ContentArr)
	})
	contentArr.push("")
	data.Others.forEach(item => {
		contentArr = contentArr.concat(item.ContentArr)
	})
	return contentArr
}


function replace(startLine: number, endLine: number, content: string) {
	if (startLine > 0) {
		startLine = startLine - 1
	}
	//核心代码
	vscode_1.window.activeTextEditor.edit((editBuilder: string) => {
		// 从开始到结束，全量替换
		const end = new vscode_1.Position(endLine, 0);
		editBuilder.replace(new vscode_1.Range(new vscode_1.Position(startLine, 0), end), content);
	});
}

// this method is called when your extension is deactivated
export function deactivate() { }

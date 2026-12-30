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
		// 解析器会把块内末尾注释挂到下一条声明。按原文顺序去重，不改变块的输出顺序。
		const statements = document.body.slice().sort((a, b) => a.loc.start.index - b.loc.start.index)
		const originals = new Map<t.ThriftStatement, string>()
		let consumed = 0
		statements.forEach((item, i) => {
			item.comments = item.comments.filter(c => c.loc.start.index >= consumed)
			consumed = item.loc.end.index
			if (item.type === t.SyntaxType.StructDefinition || item.type === t.SyntaxType.EnumDefinition ||
				item.type === t.SyntaxType.NamespaceDefinition || item.type === t.SyntaxType.IncludeDefinition ||
				item.type === t.SyntaxType.ServiceDefinition) return

			// 原样输出的声明可能与别的声明同行。loc 不含注解、分隔符和行尾注释。
			const start = Math.min(item.loc.start.index, ...item.comments.map(c => c.loc.start.index))
			if ('annotations' in item && item.annotations) consumed = item.annotations.loc.end.index
			const gap = thriftFileContent.slice(consumed, statements[i + 1]?.loc.start.index)
			const suffix = /^(?:\s*[,;]|[ \t]*(?:\/\*[\s\S]*?\*\/|(?:\/\/|#)[^\r\n]*))*/
			consumed += suffix.exec(gap)![0].length
			originals.set(item, thriftFileContent.slice(start, consumed).trim())
		})
		console.log(document)
		let contentData = new handler.ContentData()
		document.body.forEach(item => {
			switch (item.type) {
				case t.SyntaxType.StructDefinition:
					let nodeData = new handler.NodeData()
					nodeData.ContentArr = handler.StructHandler(item, thriftFileContent)
					contentData.Structs.push(nodeData)
					break;
				case t.SyntaxType.NamespaceDefinition:
					let nodeDatan = new handler.NodeData()
					nodeDatan.ContentArr = handler.namespaceHandler(item)
					contentData.NameSpaces.push(nodeDatan)
					break
				case t.SyntaxType.EnumDefinition:
					let nodeDatae = new handler.NodeData()
					nodeDatae.ContentArr = handler.enumHandler(item, thriftFileContent)
					contentData.Enums.push(nodeDatae)
					break;
				case t.SyntaxType.IncludeDefinition:
					let nodeDataI = new handler.NodeData()
					nodeDataI.ContentArr = handler.includeHandler(item)
					contentData.Includes.push(nodeDataI)
					break
				case t.SyntaxType.ServiceDefinition:
					let nodeDataS = new handler.NodeData()
					nodeDataS.ContentArr = handler.ServiceHandler(item)
					contentData.Structs.push(nodeDataS)
					break;
				default:
					let nodeDataO = new handler.NodeData()
					nodeDataO.ContentArr = [originals.get(item)!, ""]
					contentData.Others.push(nodeDataO)
			}
		})
		contentArr = concatAllData(contentData)
		console.log(contentArr)
		// 拼接所有的类型
		replace(0, vscode_1.window.activeTextEditor.document.lineCount + 1, contentArr.join("\n"))
	});

	context.subscriptions.push(disposable);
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

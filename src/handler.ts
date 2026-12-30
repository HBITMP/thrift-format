import * as t from '@byte-ferry/parser';
import { Node } from '@byte-ferry/parser';
import { type } from 'os';
import * as utils from './utils';

export class NodeData {
    ContentArr: string[] = []
}

export class ContentData {
    NameSpaces: NodeData[] = []
    Includes: NodeData[] = []
    Enums: NodeData[] = []
    Structs: NodeData[] = []
    Services: NodeData[] = []
    Others: NodeData[] = []
}

export function namespaceHandler(ns: t.NamespaceDefinition): string[] {
    let namespaceArr: string[] = new Array()
    // 评论处理
    ns.comments.forEach(item => namespaceArr.push("// " + item.value))
    let str = "namespace " + ns.scope.value + " " + ns.name.value
    namespaceArr.push(str)
    return namespaceArr
}
export function includeHandler(ns: t.IncludeDefinition): string[] {
    let inArr: string[] = new Array()
    // 评论处理
    ns.comments.forEach(item => inArr.push("// " + item.value))
    let str = "include \"" + ns.path.value + "\";"
    inArr.push(str)
    return inArr
}

// 分隔符后的注释可能挂在下一个成员上，按源码位置而不是 comments 的宿主输出。
function memberLines(node: t.StructDefinition | t.EnumDefinition | t.ServiceDefinition,
    lines: string[], source?: string, emitted?: Set<number>): string[] {
    const members = 'fields' in node ? node.fields : 'members' in node ? node.members : node.functions
    const result: string[] = []
    let lastLine = 0
    let lastMember = -1
    function addComment(index: number, line: number, text: string) {
        if (line === lastLine) {
            result[lastMember] = result[lastMember].replace(/\s+$/, "") + " " + text
        } else {
            result.push("    " + text)
        }
        emitted?.add(index)
    }

    const comments: t.Comment[] = []
    members.forEach(member => comments.push(...member.comments))
    comments.sort((a, b) => a.loc.start.index - b.loc.start.index)
    let next = 0
    function emitBefore(index: number) {
        while (next < comments.length && comments[next].loc.start.index < index) {
            const { loc, value } = comments[next++]
            const text = source ? source.slice(loc.start.index, loc.end.index).trim() : "// " + value
            addComment(loc.start.index, loc.start.line, text)
        }
    }
    members.forEach((member, i) => {
        emitBefore(member.loc.start.index)
        lastMember = result.push(lines[i]) - 1
        if (node.type === t.SyntaxType.ServiceDefinition) result.push("")
        lastLine = member.loc.end.line
    })
    emitBefore(node.loc.end.index)

    // 末项分隔符到右花括号之间的注释可能完全不在 AST 中。空块从左花括号后开始恢复。
    if (source) {
        const last = members[members.length - 1]
        let end = last ? last.loc.end : node.name.loc.end
        if (last?.annotations && last.annotations.loc.end.index > end.index) end = last.annotations.loc.end
        const tailComment = comments[comments.length - 1]
        if (tailComment && tailComment.loc.end.index > end.index) end = tailComment.loc.end

        const tail = source.slice(end.index, node.loc.end.index - 1)
        // 按完整注释取原文，块注释内的空行、缩进和花括号均不是分隔符。
        const tokens = /\/\*[\s\S]*?\*\/|(?:\/\/|#)[^\r\n]*|\{|\n/g
        let inBody = !!last
        let line = end.line
        let match: RegExpExecArray | null
        while ((match = tokens.exec(tail)) !== null) {
            const token = match[0]
            if (token === "{") inBody = true
            else if (inBody && token !== "\n") addComment(end.index + match.index, line, token.trim())
            line += (token.match(/\n/g) || []).length
        }
    }
    return result
}

export function enumHandler(en: t.EnumDefinition, source?: string, emitted?: Set<number>): string[] {
    let enArr: string[] = new Array()
    // 评论处理
    en.comments.forEach(item => enArr.push("// " + item.value))
    let name = "enum " + en.name.value + " {"
    enArr.push(name)
    let lenObj = {
        nameLen: 0,
        valueLen: 0,
    }
    en.members.forEach(item => {
        if (item.name.value.length > lenObj.nameLen) {
            lenObj.nameLen = item.name.value.length
        }
        if ((item.initializer?.value.value + "").length > lenObj.valueLen) {
            lenObj.valueLen = (item.initializer?.value.value + "").length
        }
    })


    const lines = en.members.map(item => {
        if (!item.initializer) return "    " + item.name.value
        const memberName = utils.strFill(item.name.value, lenObj.nameLen)
        const value = utils.strFill(item.initializer.value.value, lenObj.valueLen)
        return "    " + memberName + " = " + value + " "
    })
    enArr.push(...memberLines(en, lines, source, emitted))
    enArr.push("}")

    return enArr
}


// 单个结构体处理
export function StructHandler(thriftStruct: t.StructDefinition, source?: string, emitted?: Set<number>): string[] {
    let contentArr: string[] = new Array()
    //  1: required i64 submit_id,  // 提交id
    //  1  2        3   4           5
    let lenObj = {
        numLen: 0,
        optionLen: 0,
        typeLen: 0,
        fieldNameLen: 0,
        noteLen: 0,
    }

    // 字段长度处理
    thriftStruct.fields.forEach(field => {
        if (field.fieldID != undefined && (field.fieldID.value + "").length > lenObj.numLen) {
            lenObj.numLen = (field.fieldID.value + "").length + 1; // 加一个引号的长度
        }
        if (field.requiredness != undefined && field.requiredness.length > lenObj.optionLen) {
            lenObj.optionLen = field.requiredness.length;
        }
        if (field.fieldType != undefined) {
            let type = typeHandler(field.fieldType)
            if (type.length > lenObj.typeLen) {
                lenObj.typeLen = type.length;
            }
        }
        if (field.name != undefined && field.name.value.length > lenObj.fieldNameLen) {
            lenObj.fieldNameLen = field.name.value.length
        }
    })


    // 注释处理
    if (thriftStruct.comments.length > 0) {
        thriftStruct.comments.forEach(comment => {
            contentArr.push("// " + comment.value)
        })
    }
    contentArr.push("struct " + thriftStruct.name.value + " {")
    // 字段处理
    const lines = thriftStruct.fields.map(field => {
        let fieldValue = {
            numberValue: "",
            optionValue: "",
            typeValue: "",
            namevalue: "",
        }

        if (field.fieldID != undefined) {
            fieldValue.numberValue = "    " + utils.strFill(+field.fieldID.value + ":", lenObj.numLen);
        }
        if (field.requiredness != undefined) {
            fieldValue.optionValue = utils.strFill(field.requiredness, lenObj.optionLen);
        }
        if (field.fieldType != undefined) {
            let type = typeHandler(field.fieldType)
            fieldValue.typeValue = utils.strFill(type, lenObj.typeLen + 1);
            if (field.requiredness == undefined) {
                fieldValue.typeValue = utils.strFill(fieldValue.typeValue, lenObj.typeLen + lenObj.optionLen + 2)
            }
        }
        if (field.name != undefined) {
            fieldValue.namevalue = utils.strFill(field.name.value, lenObj.fieldNameLen + 2);
        }
        return fieldValue.numberValue + fieldValue.optionValue + fieldValue.typeValue + fieldValue.namevalue + ";"
    })
    contentArr.push(...memberLines(thriftStruct, lines, source, emitted))
    contentArr.push("}")
    contentArr.push("")
    return contentArr
}

// 类型处理
function typeHandler(typeStruct: t.FunctionType): string {
    switch (typeStruct.type) {
        case t.SyntaxType.Identifier:
            return typeStruct.value
        case t.SyntaxType.MapType:
            let keyType = typeHandler(typeStruct.keyType)
            let valueType = typeHandler(typeStruct.valueType)
            return "map<" + keyType + ", " + valueType + ">"
        case t.SyntaxType.ListType:
            let listType = typeHandler(typeStruct.valueType)
            return "list<" + listType + ">"
        default:
            return typeStruct.type.substr(0, typeStruct.type.length - 7).toLocaleLowerCase()

    }
}

export function ServiceHandler(serviceStruct: t.ServiceDefinition, source?: string, emitted?: Set<number>): string[] {
    const contentArr = serviceStruct.comments.map(item => "// " + item.value)
    contentArr.push("service " + serviceStruct.name.value + " {")
    // 只生成方法签名，方法注释与块内尾注由 memberLines 统一归位。
    const lines = serviceStruct.functions.map(functionLine)
    contentArr.push(...memberLines(serviceStruct, lines, source, emitted))
    contentArr.push("}")
    return contentArr
}

export function FunctionHandler(funStruct: t.FunctionDefinition): string[] {
    const comments = funStruct.comments.map(item => "    // " + item.value)
    return [...comments, functionLine(funStruct), ""]
}

function functionLine(funStruct: t.FunctionDefinition): string {
    let funStr = "    " + typeHandler(funStruct.returnType) + " " + funStruct.name.value + "("
    if (funStruct.fields.length > 0) {
        let flag: boolean = false
        funStruct.fields.forEach(item => {
            if (item.fieldType != undefined) {
                funStr += item.fieldID?.value + ": " + typeHandler(item.fieldType) + " " + item.name.value
                flag = true
            }
        })
        if (flag) {
            funStr = funStr.substring(0, funStr.length - 1)
        }
    }
    return funStr + ");"
}
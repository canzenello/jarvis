if True:
print("test")


🔍 Loop scope: lines 5-10, current line: 22, in scope: false
extensionHostProcess.js:170
❌ Variable 'name' is out of loop scope on line 22
extensionHostProcess.js:170
✅ PYTHON issue on line 22: Variable is not defined
extensionHostProcess.js:170
🔍 Processing line 23: "name = "John""
extensionHostProcess.js:170
🔍 Indentation rule check line 23: "    name = "John"
" (pattern: /^[a-zA-Z_].*$/)
extensionHostProcess.js:170
🔍 Processing line 25: "display_name()"
extensionHostProcess.js:170
🔍 Indentation rule check line 25: "display_name()
" (pattern: /^[a-zA-Z_].*$/)
extensionHostProcess.js:170
🎯 Analysis complete! Processed 26 lines, found 4 python issues
extensionHostProcess.js:170
📋 Fixing 4 python issues
extensionHostProcess.js:170
🔧 Applying python fix 1/4: undefined-variable-21
extensionHostProcess.js:170
   Line 22: Variable is not defined
extensionHostProcess.js:170
🔧 Applying python fix 2/4: invalid-int-conversion-17
extensionHostProcess.js:170
   Line 18: Invalid string for integer conversion
extensionHostProcess.js:170
indexing file:///d%3A/Ai/Assistant/ai_assistant_v1
extensionHostProcess.js:170
🔧 Applying python fix 3/4: undefined-variable-14
extensionHostProcess.js:170
   Line 15: Variable is not defined
extensionHostProcess.js:170
🔧 Applying python fix 4/4: dict-missing-colon-1
extensionHostProcess.js:170
   Line 2: Missing colon in dictionary
extensionHostProcess.js:170
✅ Successfully fixed all python issues
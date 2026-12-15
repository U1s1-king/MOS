' Hidden-console launcher for the frameless WebView2 desktop shell.
' Runs python.exe (not pythonw.exe) without a visible console; WebView2 GPU/worker
' initialization works reliably with this launch path.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
args = ""
For i = 0 To WScript.Arguments.Count - 1
  args = args & " """ & WScript.Arguments(i) & """"
Next
sh.Run "python scripts\desktop_shell.py" & args, 0, False

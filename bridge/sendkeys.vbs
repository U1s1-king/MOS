Set sh = CreateObject("WScript.Shell")
If WScript.Arguments.Count > 0 Then
  sh.SendKeys WScript.Arguments(0)
End If

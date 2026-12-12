Option Explicit

Dim shell, fso, processEnv, nodePath, rootPath, scriptPath, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
Set processEnv = shell.Environment("PROCESS")

rootPath = "C:\super-cheap"
scriptPath = rootPath & "\daemon.js"
nodePath = "C:\Program Files\nodejs\node.exe"

processEnv("SC_SYNC_INTERVAL_MINUTES") = "5"
processEnv("SC_SYNC_DAYS_BACK") = "14"
processEnv("SC_SYNC_RETRY_SECONDS") = "60"
processEnv("SC_SYNC_HTTP_TIMEOUT_SECONDS") = "120"

If fso.FileExists(nodePath) Then
  command = """" & nodePath & """ """ & scriptPath & """"
Else
  command = "node.exe """ & scriptPath & """"
End If

shell.CurrentDirectory = rootPath
shell.Run command, 0, False

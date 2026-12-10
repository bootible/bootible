# Prints the title of the window that has the keyboard. With -ProcessId, first
# brings that process's window to the front. Used by the screen reader test so it
# never presses a key into a window that is not bootible's.
param([int]$ProcessId = 0)

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class BootibleForeground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
}
"@

if ($ProcessId -gt 0) {
    $shell = New-Object -ComObject WScript.Shell
    [void]$shell.AppActivate($ProcessId)
    Start-Sleep -Milliseconds 700
}
$title = New-Object System.Text.StringBuilder 512
[void][BootibleForeground]::GetWindowText([BootibleForeground]::GetForegroundWindow(), $title, 512)
$title.ToString()

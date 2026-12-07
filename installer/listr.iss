; Listr Windows installer (Inno Setup 6). Built by windows\Build Windows Installer.bat
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#define MyAppName "Listr"
#define MyAppExe "Listr.exe"

[Setup]
AppId={{52CF8440-2426-4C47-A0DF-F293F08076A1}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=Steven Melin
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\release
OutputBaseFilename=Listr-{#MyAppVersion}-Windows-Setup
SetupIconFile=..\build\icon.ico
UninstallDisplayIcon={app}\{#MyAppExe}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
CloseApplications=no
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "..\release\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\docs\README.txt"; DestDir: "{app}"; Flags: ignoreversion isreadme

[Icons]
Name: "{group}\Listr"; Filename: "{app}\{#MyAppExe}"
Name: "{group}\Listr README"; Filename: "{app}\README.txt"
Name: "{group}\Uninstall Listr"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Listr"; Filename: "{app}\{#MyAppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "Open Listr now"; Flags: nowait postinstall skipifsilent

[Code]
// Close a running Listr before installing/uninstalling, so Setup never has to ask.
procedure CloseRunningListr();
var
  Code: Integer;
begin
  // ask it to close normally first ...
  if Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM Listr.exe /T', '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0) then
    Sleep(2500);
  // ...then make sure nothing is left behind
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM Listr.exe /T', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  CloseRunningListr();
  Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  CloseRunningListr();
  Result := True;
end;

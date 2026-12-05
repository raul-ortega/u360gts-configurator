; NSIS installer for u360gts-configurator (Windows).
;
; Build with, for example:
;   makensis -DAPP_NAME="u360gts configurator" \
;            -DAPP_EXE="u360gts-configurator.exe" \
;            -DAPP_DIR=/path/to/windows/app \
;            -DOUT_FILE=/out/u360gts-configurator-installer_4.3.1_win64.exe \
;            installer.nsi
;
; APP_DIR must contain the NW.js Windows runtime (nw.exe renamed to APP_EXE,
; package.nw with the application, *.dll, *.pak, locales/, ...).

!include "MUI2.nsh"

!ifndef APP_NAME
  !define APP_NAME "u360gts configurator"
!endif
!ifndef APP_EXE
  !define APP_EXE "u360gts-configurator.exe"
!endif
!ifndef APP_DIR
  !error "APP_DIR is not defined"
!endif
!ifndef OUT_FILE
  !error "OUT_FILE is not defined"
!endif

Name "${APP_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$PROGRAMFILES\${APP_NAME}"
InstallDirRegKey HKLM "Software\${APP_NAME}" "InstallDir"
RequestExecutionLevel admin
ShowInstDetails show
ShowUninstDetails show

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "${APP_DIR}/*"

  WriteRegStr HKLM "Software\${APP_NAME}" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}"
SectionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$INSTDIR"
SectionEnd

#!/usr/bin/env bash
set -euo pipefail

temp_root="$(mktemp -d)"
mount="$temp_root/mount"
pid=""
cleanup() {
  if [ -n "$pid" ]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  hdiutil detach "$mount" -quiet 2>/dev/null || true
  rm -rf "$temp_root"
}
trap cleanup EXIT
mkdir "$mount" "$temp_root/Applications"
hdiutil attach "$1" -nobrowse -readonly -mountpoint "$mount" -quiet
app="$temp_root/Applications/Orbit Packtisch Beta.app"
ditto "$mount/Orbit Packtisch Beta.app" "$app"
plist="$app/Contents/Info.plist"
test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$plist")" = com.edslabs.orbit.packtisch.beta
test "$(/usr/libexec/PlistBuddy -c 'Print LSMinimumSystemVersion' "$plist")" = 15.0
bin="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$plist")"
test "$(lipo -archs "$bin")" = arm64
codesign --verify --deep --strict "$app"
"$bin" > "$temp_root/launch.log" 2>&1 &
pid=$!
cat > "$temp_root/window.swift" <<'SWIFT'
import CoreGraphics
import Foundation

let pid = Int(CommandLine.arguments[1])!
for _ in 0..<45 {
    let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]]
    if windows?.contains(where: {
        ($0[kCGWindowOwnerPID as String] as? Int) == pid &&
        ($0[kCGWindowLayer as String] as? Int) == 0
    }) == true {
        print("Found the installed Packtisch application window.")
        exit(0)
    }
    Thread.sleep(forTimeInterval: 1)
}
exit(1)
SWIFT
swift "$temp_root/window.swift" "$pid" || { cat "$temp_root/launch.log"; exit 1; }

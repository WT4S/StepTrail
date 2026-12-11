-- StepTrail launcher (steptrail-launcher.applescript)
-- Opens the StepTrail dashboard in Chrome (or Edge if Chrome
-- isn't installed). If the dashboard is already open, it jumps to that tab.
--
-- After any change to this file, rebuild the app (run in Terminal):
--   osacompile -o ~/Applications/StepTrail.app ~/Claude_Projects/StepTrail/steptrail-launcher.applescript
-- Then open it from Spotlight: Cmd+Space, type StepTrail.
--
-- The extension ID below stays the same because manifest.json has a fixed "key".
-- Don't remove that key, or this shortcut will stop finding the dashboard.

property extId : "coadhmfbgpiiehfpkgpcfkmpejilnood"

on run
	set dashUrl to "chrome-extension://" & extId & "/editor.html"
	if appExists("Google Chrome") then
		openIn("Google Chrome", dashUrl)
	else if appExists("Microsoft Edge") then
		openIn("Microsoft Edge", dashUrl)
	else
		display dialog "StepTrail needs Google Chrome or Microsoft Edge." with title "StepTrail" buttons {"OK"} default button 1 with icon caution
	end if
end run

on appExists(appName)
	try
		do shell script "open -Ra " & quoted form of appName
		return true
	on error
		return false
	end try
end appExists

on openIn(appName, dashUrl)
	using terms from application "Google Chrome"
		tell application appName
			activate
			-- Already open? Bring that tab to the front.
			repeat with w in windows
				set i to 0
				repeat with t in tabs of w
					set i to i + 1
					if URL of t contains extId then
						set active tab index of w to i
						set index of w to 1
						return
					end if
				end repeat
			end repeat
			-- Otherwise open it in a new tab (or a new window if none are open).
			if (count of windows) is 0 then
				make new window
				set URL of active tab of front window to dashUrl
			else
				tell front window to make new tab with properties {URL:dashUrl}
			end if
		end tell
	end using terms from
end openIn

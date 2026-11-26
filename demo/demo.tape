# Render with vhs (https://github.com/charmbracelet/vhs):  npm run build && vhs demo/demo.tape
# Writes demo/demo.gif. Runs demo/demo.sh, which uses a throwaway HOME.
Output demo/demo.gif

Set Shell "bash"
Set FontSize 18
Set Width 1200
Set Height 760
Set Padding 24
Set TypingSpeed 40ms
Set Theme "Catppuccin Mocha"

Hide
Type "clear" Enter
Show

Type "demo/demo.sh" Sleep 400ms Enter
Sleep 14s

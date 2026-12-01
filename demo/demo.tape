# Record an animated demo with VHS: https://github.com/charmbracelet/vhs
#   vhs demo/demo.tape
#
# The static README hero (docs/demo.svg) is generated separately with:
#   npm run demo:svg

Output demo/demo.gif

Set Shell "bash"
Set FontSize 15
Set Width 1100
Set Height 700
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 55ms

Type "npx portauthority --demo"
Enter
Sleep 3s

# Ask to kill the selected app, then back out without killing anything.
Type "k"
Sleep 2s
Type "n"
Sleep 1s

Type "q"
Sleep 1s

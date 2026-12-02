# Accessibility

arcane-web reproduces the original game's screens. The game is drawn with WebGL, it is played with a mouse or touch
on a moving 3D scene, and it uses colour and sound as cues. The keyboard is used only to type text, such as names
and chat.

Known limitations:

- Screen readers cannot read the game's screens, because everything is drawn into one canvas. The only exception is
  the connect screen, which is plain HTML.
- There is no keyboard-only way to play, and the game has no colour-blind mode or caption for sound cues.
- The browser's zoom scales the whole game. Its text size cannot be changed on its own.

Supported environments: desktop Chromium-based browsers first; the browser tests also run WebKit.

If something in arcane-web itself (its setup, its documentation, or a screen it adds) is hard to use with
assistive technology, please open an issue. Use the feature request form, and say which tool or setup you use.

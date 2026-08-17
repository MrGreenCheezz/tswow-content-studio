# Third-party notices

tswow Content Studio itself has no runtime dependencies. It does redistribute one
compiled third-party component, whose license requires the notice below to travel
with it.

---

## tools/mpqextractor.exe

A small command-line utility used to extract `Interface\*` textures and icons from
a WoW client's MPQ archives. It is a thin wrapper built against **StormLib**.

- Upstream: <https://github.com/ladislav-zezula/StormLib>
- License: MIT

```
The MIT License (MIT)

Copyright (c) 1999-2013 Ladislav Zezula

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

StormLib in turn bundles the components below, which are covered by the notice
above as distributed in the StormLib source tree:

| Component | Author |
|---|---|
| libtomcrypt, libtommath | Tom St Denis |
| zlib | Jean-loup Gailly, Mark Adler |
| bzip2 | Julian Seward |
| pklib, huffman, adpcm, sparse, lzma, jenkins | as shipped by StormLib |

---

## Not redistributed

No World of Warcraft game data ships in this repository. Textures, icons, DBC
records and FrameXML sources are read from the client the user already owns and
are written only into that user's local `cache/` directory, which is excluded from
version control.

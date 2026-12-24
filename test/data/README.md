# VISTA default test dataset

`VISTA_default_dataset/` is the built-in inspection dataset used by the
**Load Test Data** and **Download Test Data (.zip)** actions on the Project
Data > Load Images tab. It contains 1080 JPEG images of one drawing and lot:
90 serials (`001`-`090`), six sides (`A`-`F`) and two modalities.

| Folder               | Modality            | Sides      | Images |
|----------------------|---------------------|------------|--------|
| `optical_AB/`        | `optical`           | A, B       | 180    |
| `optical_CDEF/`      | `optical`           | C, D, E, F | 360    |
| `acoustic_FIE_AB/`   | `acoustic`, `FIE`   | A, B       | 180    |
| `acoustic_FIE_CDEF/` | `acoustic`, `FIE`   | C, D, E, F | 360    |

## Filename convention

```text
<drawing>_<lot>_<serial>_<side>_<modality>[_<scan>].jpg
```

| Filename                                 | drawing | lot      | serial | side | modality | scan |
|------------------------------------------|---------|----------|--------|------|----------|------|
| `0A1234_17760704_001_A_optical.jpg`      | 0A1234  | 17760704 | 001    | A    | optical  | -    |
| `0A1234_17760704_001_A_acoustic_FIE.jpg` | 0A1234  | 17760704 | 001    | A    | acoustic | FIE  |

`VISTA_default_dataset/regex.txt` holds the regular expression Load Test Data
applies to every filename stem. Named groups become image metadata keys
verbatim (`drawing`, `lot`, `serial`, `side`, `modality`, `scan`); optional
groups that do not match (for example `scan` on optical images) are omitted.
Loaded images also carry the internal marker `source: vista-test-data`.

The same expression can be pasted into the Upload Images metadata extraction
(regex mode) or the Metadata Manager after downloading the zip:

```text
^(?<drawing>[^_]+)_(?<lot>[^_]+)_(?<serial>[^_]+)_(?<side>[^_]+)_(?<modality>[^_]+)(?:_(?<scan>[^_]+))?$
```

Load Test Data creates images only; it does not assign them to inspection
parts. Use Images to Parts afterwards to group them.

The zip download (`GET /api/test-data/download`) keeps the four subfolders
under a top-level `VISTA_default_dataset/` folder and omits `regex.txt`.

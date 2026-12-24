# User Guide

Welcome to VISTA! This guide will help you get started with organizing, classifying, and collaborating on visual content.

## Table of Contents

1. [Introduction](#introduction)
2. [Getting Started](#getting-started)
3. [Projects](#projects)
4. [Images](#images)
5. [Classifications](#classifications)
6. [Comments & Collaboration](#comments--collaboration)
7. [ML Analysis](#ml-analysis)
8. [Metadata](#metadata)
9. [API Keys](#api-keys)
10. [Best Practices](#best-practices)
11. [Troubleshooting](#troubleshooting)

## Introduction

VISTA is a web application designed to help teams organize, classify, and collaborate on visual content. Whether you're managing a dataset for machine learning, organizing photos for a project, or collaborating with a team on visual content, this application provides the tools you need.

### Key Features

- **Project Organization** - Group images into projects with team-based access
- **Image Classification** - Apply custom labels to categorize images
- **Collaboration** - Add comments and share insights with your team
- **ML Integration** - View machine learning analysis results with interactive overlays
- **Safe Deletion** - Soft delete with recovery period before permanent removal
- **Search & Filter** - Find images quickly with filtering and search
- **API Access** - Programmatic access for automation

### Who Should Use This Guide

This guide is for end users who want to:
- Organize and manage image collections
- Classify and label images
- Collaborate with team members
- View and export ML analysis results
- Integrate with other tools via API

For technical setup and administration, see the [Admin Guide](admin-guide.md).
For development and customization, see the [Developer Guide](developer-guide.md).

## Getting Started

### Accessing the Application

1. Open your web browser and navigate to your organization's VISTA URL
2. Log in using your organization's authentication system
3. You'll see the home page with a list of projects you have access to

### User Interface Overview

**Home Page:**
- List of all projects you can access
- Create new project button
- Search and filter options

**Project View:**
- Grid of images in the project
- Upload new images
- Manage project settings
- Access project metadata

**Image View:**
- Full-size image display
- Classification controls
- Comment section
- ML analysis panel (if available)
- Image metadata

### Navigation

- **Home** - Click the logo or "Home" link to return to the project list
- **Projects** - Click a project name to view its images
- **Images** - Click an image thumbnail to view details
- **Back** - Use your browser's back button or on-screen back links

## Projects

Projects are the top-level organizational unit for your images. Each project belongs to a group, and only members of that group can access it.

### Creating a Project

1. From the home page, click "Create New Project"
2. Enter the following information:
   - **Name:** A descriptive name for your project
   - **Description:** Optional details about the project
   - **Group:** Select the group that should have access
3. Click "Create"

The new project will appear in your project list.

### Viewing Projects

**Project List:**
- Shows all projects you have access to
- Displays project name, description, and image count
- Search by name or filter by group

**Project Details:**
- Click on a project to view its images
- See project metadata and settings
- Upload new images
- Manage classifications

### Editing Projects

1. Navigate to the project
2. Click "Edit Project" or settings icon
3. Update the name, description, or metadata
4. Click "Save Changes"

### Deleting Projects

Warning: Deleting a project will delete all images within it after the retention period.

1. Navigate to the project
2. Click "Delete Project"
3. Confirm the deletion
4. The project and its images will be soft-deleted (recoverable for 60 days by default)

### Project Metadata

Add custom key-value metadata to projects in Project Data > Metadata Manager > Project metadata:

1. Navigate to the project and open Project Data > Metadata Manager
2. Choose "Project metadata"
3. Add changes (set a value, remove or rename a key, or link a parent or child project)
4. Click "Preview changes", check the result, then "Confirm and apply"

Linking a project as a parent also lists this project as that project's child, and the other way round. You need to be an Engineer or Administrator in the other project's access group, and that project must not be archived or locked.

### Metadata Manager

Project Data > Metadata Manager changes the metadata of many images at once. It is one column, top to bottom:

1. **Select images:** tick "All images", build conditions (filename contains, metadata key equals, and so on), or type them under "Advanced", for example `filename ^= lot7 AND key:grade = A`
2. **Current metadata:** the metadata of the selected images (or, with "Show", of one of them). Change it in place:
   - Double-click a value, type the new value (choose Text, Number, True or false, or Empty), and click Apply (or press Enter; Escape cancels). When the selected images do not all have that value, VISTA asks whether to change only the images that have it, all selected images, or cancel
   - In the value editor, "Extract from filename" looks for the key's name in the filename (for example `grade` in `lot7_grade_A.png`) and proposes the text after it (`A`). Edit it if needed and Apply, or click "Repeat filename matching for all N selected images" to do the same for every selected image; images whose filename lacks the key are left unchanged and listed as conflicts
   - Double-click a key to rename it or to remove it
   - "Find and replace" replaces a whole value or text inside values of one key; "Add key" sets a new key
   - Each Apply only stages the change: nothing is saved yet. Staged changes are listed in order, and Undo (greyed out until something is staged) removes the last one
3. **Preview:** the metadata as it will be after the staged changes, with added, changed and removed keys marked. "Changes per image" lists every image's before and after values. Click "Confirm and apply" to save the staged changes as one recorded version

Every change is recorded under History. Revert a whole version, one image, or go back to an earlier version; values edited since then can be kept or overwritten.

Current metadata is shown in three sections:

- **User supplied:** values people entered, such as lot number and modality, whether typed at upload, extracted from filenames, or set in the Metadata Manager
- **Derived:** values VISTA read from the data file at upload, such as `pixel_dtype`, `bit_depth`, `width` and `height`; text files (for example segmentation `.txt` files) get `text_encoding` and `line_count`. Images uploaded before an inspection was added keep only what was recorded then
- **Internal:** bookkeeping VISTA uses itself, such as `storage_status` and Analyze provenance. This section starts collapsed, and many images have none

The Project metadata view shows the project's own keys the same way, followed by its list of changes (set, remove, rename, link a parent or child project) and its preview.

Viewers can see the Metadata Manager and its history but cannot change anything.

Use cases:
- Track dataset versions
- Store project-specific settings
- Add custom attributes for filtering

## Images

### Uploading Images

**Single Upload:**
1. Navigate to the project
2. Click "Upload Image" or drag-and-drop
3. Select an image file (JPG, PNG, GIF supported)
4. Optionally configure filename metadata extraction (see below)
5. Optionally add metadata
6. Click "Upload"

**Bulk Upload:**
1. Click "Upload Multiple"
2. Select multiple images (Ctrl/Cmd+Click)
3. All images will be uploaded to the project

**Supported Formats:**
- JPEG (.jpg, .jpeg)
- PNG (.png)
- GIF (.gif)

Text files stored with the images, such as segmentation `.txt` files (also `.csv`, `.json`, `.md`, `.log`, `.yaml`, `.xml`), are shown as text: the gallery thumbnail is a preview of the first lines, and the image view and Inspection tiles show the file's text (the first 256 KB of a large file).

**Size Limits:**
- Maximum file size: 10 MB (configurable by administrator)

### Extracting Metadata from Filenames

When images follow a consistent naming convention, the **Metadata extraction
(optional)** section on **Project Data → Load Images** extracts metadata
key-value pairs from each filename at upload time. It is optional: until a
parsing method is set up, upload behaves exactly as before. It uses the same
parsing as **Images to Parts**.

Pick a **Parsing method** (Simple (delimiter), Pattern or Regex) and a
**Sample filename** from the files you are uploading (or the S3 files you
listed) to preview. **How does this work?** shows short help with an example
for the selected method.

#### Simple (delimiter)

Type the delimiter (any character or text, including a space). The sample
filename (without extension) is split into pieces; type a metadata key under
each piece you want to keep. Pieces with no key are skipped.

For `123abc_001_front_optical.png` with delimiter `_` and keys `lot`,
`serial_number`, `side_identifier`, `modality`:

```json
{ "lot": "123abc", "serial_number": "001", "side_identifier": "front", "modality": "optical" }
```

#### Pattern

Type the filename's shape with `{key}` around each piece that changes, using
the metadata key as the name. Fixed text must appear as written (spaces and
capital letters don't have to match exactly). Use `{*}` to skip a piece.

For `MC5007 LOT-06 SN 06001_V1.jpg`, the pattern
`{design_number} LOT-{lot_number} SN {serial_number}_{side}` gives:

```json
{ "design_number": "MC5007", "lot_number": "06", "serial_number": "06001", "side": "V1" }
```

#### Regex

Enter a regular expression. Each capture group gets a key box; named groups
`(?<key>…)` fill in their key automatically, and you can edit any key. Groups
with an empty key are skipped. An **Ignore case** option is available.

For `scan-serialAB12C-cam3.png`, `serial(?<serial_number>[A-Z0-9]+)-cam(\d)`
with `camera` typed under the second group gives
`{ "serial_number": "AB12C", "camera": "3" }`.

#### Preview, warnings and upload blocking

- **Key-Value Preview** shows the JSON for the selected sample filename.
- Upload is blocked if the pattern or regex is invalid, or if the same key is
  used for two pieces.
- Files that don't match a Pattern or Regex still upload, without extracted
  metadata; a warning shows how many files don't match.

#### Advanced Settings

**Load Files from S3**, **Associate Metadata**, **Metadata (Optional JSON)**
and **Import Data** (project bundle import) are in the collapsible **Advanced
Settings** menu below Metadata extraction. It opens automatically while one of these
is in use. **Upload Images**, **Load Test Data** and **Download Test Data (.zip)**
are always visible.

Manually entered JSON is merged with extracted metadata; manual values win
when the same key appears in both.

Project bundle **export** is on its own **Project Data → Export Data** tab.

#### Built-in test dataset

VISTA ships a demo inspection dataset, `VISTA_default_dataset`: 1080 JPEG
images of drawing `0A1234`, lot `17760704`, serials `001`-`090`, sides `A`-`F`,
in two modalities (optical, and acoustic with scan `FIE`).

- **Load Test Data** adds the whole dataset to the current project. The
  progress bar under the buttons shows how much has loaded, and **Cancel** stops
  the load; images already loaded stay. Clicking it again skips images
  already in the project, so it also finishes an interrupted load. Test images
  you deleted are not re-created; restore them from **Recently Deleted**
  (permanently deleted ones stay removed). Every image
  gets its filename metadata (below). Images are not assigned to parts; use
  **Images to Parts** for that.
- **Download Test Data (.zip)** saves `VISTA_default_dataset.zip`. Any signed-in
  user can download it, without a project. The zip keeps the four folders
  `optical_AB`, `optical_CDEF`, `acoustic_FIE_AB` and `acoustic_FIE_CDEF`.

Filenames follow `<drawing>_<lot>_<serial>_<side>_<modality>[_<scan>].jpg`:

| Filename | Metadata |
|---|---|
| `0A1234_17760704_001_A_optical.jpg` | drawing `0A1234`, lot `17760704`, serial `001`, side `A`, modality `optical` |
| `0A1234_17760704_001_A_acoustic_FIE.jpg` | the same, with modality `acoustic` and scan `FIE` |

To try metadata extraction yourself, unzip the download and drag the images
into **Upload Images**. Then, under **Metadata extraction**, choose **Regex**
and enter:

```text
^(?<drawing>[^_]+)_(?<lot>[^_]+)_(?<serial>[^_]+)_(?<side>[^_]+)_(?<modality>[^_]+)(?:_(?<scan>[^_]+))?$
```

Upload then applies the same keys Load Test Data does. The same expression works in the
Metadata Manager's advanced extract and in Images to Parts grouping.

### Viewing Images

**Gallery View:**
- Grid of thumbnail images
- Hover to see quick info
- Click to view full size

**Detail View:**
- Full-size image display
- Zoom controls
- Classification panel
- Comments
- Metadata
- ML analysis (if available)

**Navigation:**
- Use arrow keys or on-screen arrows to move between images
- Click "Back to Gallery" to return to project view

### Image Information

Each image displays:
- **Filename** - Original filename
- **Upload Date** - When it was uploaded
- **Uploader** - Who uploaded it
- **File Size** - Size in MB/KB
- **Dimensions** - Width x height in pixels
- **Classifications** - Applied labels
- **Comments** - Team comments
- **Metadata** - Custom key-value pairs

### Image Metadata

Add custom metadata to individual images:

1. Navigate to the image detail view
2. Click "Edit Metadata"
3. Add key-value pairs
4. Click "Save"

Example use cases:
- `camera: Canon EOS R5`
- `location: Building A, Room 101`
- `date_captured: 2024-01-15`
- `lighting: natural`

### Downloading Images

**Single Image:**
1. View the image
2. Click "Download" or right-click > "Save As"

**Multiple Images:**
1. Select images in gallery view (checkbox selection)
2. Click "Download Selected"
3. Images will be downloaded as a ZIP file

### Deleting Images

Images use a two-stage deletion process for safety:

**Soft Delete (Recoverable):**
1. Select image(s) in gallery or detail view
2. Click "Delete"
3. Optionally provide a reason
4. Confirm deletion
5. Images are hidden but retained for 60 days

**Recovering Deleted Images:**
1. In the project, click "Show Deleted"
2. Select deleted images
3. Click "Restore"

**Hard Delete (Permanent):**
- After 60 days, soft-deleted images are permanently removed
- Administrators can force immediate hard deletion if needed
- Hard deletion cannot be undone

## Classifications

Classifications are custom labels you can apply to images to categorize and organize them.

### Creating Classification Classes

Before classifying images, create the classification classes:

1. Navigate to the project
2. Click "Manage Classes"
3. Click "Add Class"
4. Enter:
   - **Name:** Label name (e.g., "Cat", "Defect Type A")
   - **Description:** Optional details
5. Click "Create"

**Class Examples:**
- Quality control: "Pass", "Fail", "Needs Review"
- Object types: "Car", "Pedestrian", "Bicycle"
- Medical: "Normal", "Abnormal", "Unclear"
- Defects: "Scratch", "Dent", "Discoloration"

### Classifying Images

**Single Image:**
1. View the image
2. In the Classifications panel, select a class from the dropdown
3. Click "Add Classification"
4. The label will appear on the image

**Multiple Images:**
1. In gallery view, select multiple images (checkbox)
2. Click "Classify Selected"
3. Choose a class
4. Click "Apply"

**Removing Classifications:**
1. View the image
2. In the Classifications panel, click the "X" next to the classification
3. Confirm removal

### Viewing Classifications

**On Images:**
- Classifications appear as labels/tags on the image
- Multiple classifications can be applied to one image

**Filtering by Classification:**
1. In the project gallery view
2. Click "Filter"
3. Select one or more classes
4. Only images with those classifications will be shown

### Editing Classes

1. Navigate to the project
2. Click "Manage Classes"
3. Click "Edit" next to a class
4. Update name or description
5. Click "Save"

Note: Editing a class name updates it everywhere it's used.

### Deleting Classes

Warning: Deleting a class removes all classifications using that class.

1. Click "Manage Classes"
2. Click "Delete" next to the class
3. Confirm deletion
4. All instances of that classification will be removed from images

## Comments & Collaboration

Add comments to images to share insights, ask questions, or document findings with your team.

### Adding Comments

1. Navigate to the image detail view
2. Scroll to the Comments section
3. Type your comment in the text box
4. Click "Post Comment"

**Comment Tips:**
- Be specific and constructive
- Reference specific parts of the image
- Use @mentions if your system supports it
- Add relevant context

### Viewing Comments

**On Image:**
- Comments appear in chronological order
- Shows author, timestamp, and comment text
- Most recent comments at the bottom

**Comment Count:**
- Number of comments shown on image thumbnails
- Click to view all comments

### Editing Comments

1. Find your comment
2. Click "Edit" (only your own comments)
3. Update the text
4. Click "Save"

Note: Edited comments show an "Edited" indicator.

### Deleting Comments

1. Find your comment
2. Click "Delete" (only your own comments)
3. Confirm deletion

Note: Deleted comments cannot be recovered.

### Comment Best Practices

**Good Comments:**
- "The lighting in the upper-left corner appears overexposed"
- "Confirmed defect at 10:00 position, approximately 2mm"
- "This sample matches the reference image from batch 123"

**Less Helpful:**
- "Looks bad"
- "???"
- "See me"

## ML Analysis

If your organization has integrated machine learning pipelines, you can view analysis results directly in the application.

### What is ML Analysis?

ML Analysis displays the results of automated image analysis, such as:
- Object detection (bounding boxes)
- Segmentation (heatmaps)
- Classification scores
- Feature detection
- Anomaly detection

Note: Users cannot trigger ML analysis directly - it's initiated by automated pipelines or administrators.

### Viewing ML Analysis Results

1. Navigate to an image that has been analyzed
2. Look for the "ML Analysis" panel or indicator
3. Click to view available analyses

**If Multiple Analyses:**
- Select the analysis you want to view from the dropdown
- Each analysis shows the model name and timestamp

### Understanding Visualizations

**Bounding Boxes:**
- Rectangular boxes around detected objects
- Each box may have a label and confidence score
- Different colors may represent different classes

**Heatmaps:**
- Color-coded overlay showing areas of interest
- Warmer colors (red/yellow) typically indicate higher confidence
- Cooler colors (blue/green) indicate lower confidence

**Side-by-Side View:**
- Toggle to view original and analyzed images side-by-side
- Useful for comparing before and after

### Adjusting Visualization Settings

**Opacity:**
- Use the opacity slider to adjust overlay transparency
- 100% = fully opaque, 0% = invisible
- Find the right balance to see both image and analysis

**Toggle Overlays:**
- Check/uncheck boxes to show/hide specific overlays
- Useful when multiple analysis types are present

**Zoom:**
- Zoom in to see details in bounding boxes or heatmaps
- Pan around the image to explore different areas

### Exporting ML Results

**Export as JSON:**
1. View the ML analysis
2. Click "Export" > "JSON"
3. Save the file containing all annotations

**JSON Format:**
```json
{
  "analysis_id": "uuid",
  "model_name": "yolo_v8",
  "annotations": [
    {
      "type": "bounding_box",
      "class_name": "person",
      "confidence": 0.95,
      "bbox": [x, y, width, height]
    }
  ]
}
```

**Export as CSV:**
1. Click "Export" > "CSV"
2. Save the file for use in spreadsheets

Use cases:
- Further analysis in other tools
- Record keeping
- Training data generation
- Quality assurance

### Filtering by ML Results

Some implementations allow filtering by ML-detected classes:

1. In project view, click "Filter"
2. Select "ML Detected: [class name]"
3. View only images where ML detected that class

### Preparing Images in Pipeline Studio: Align, Crop and Resize

The Analyze tab's Pipeline Studio has three Preprocessing blocks that make sure only the region of interest reaches the analysis blocks after them. Add a block to the workflow, select it, and click **Open Align tool**, **Open Crop tool** or **Open Resize tool**. Each tool shows the incoming image (what the earlier blocks pass to it) next to a preview of what it sends to the next block. The arrow buttons step through the images in the Input Images selection. All of a block's settings are in its tool; the block's settings panel shows only the button and a one-line summary.

- **Align** rotates and shifts every image so parts have the same orientation as a reference image. Choose the **Method** first. **Part outline (plain parts)**, the default, finds the part's outline against the background and turns and shifts it onto the reference part's outline. **Feature matching (ORB/SIFT)** matches small details between the image and the reference instead. Keep Part outline when the part is plain and has little texture, or the background has a repeating pattern such as stripes; feature matching fails or gives wrong rotations on such images. Part outline corrects rotation and shift only (up to 45 degrees). Its **Part polarity** says whether the part is brighter or darker than the background (**Detect automatically** by default). Without a box the largest part is used. To pick a part, drag a box on the reference image over it (the box may be inside the part or around it); VISTA then finds the same part in every image wherever it has moved. With Feature matching, on the reference image, drag boxes around corners, fiducials or other distinct features that appear in every image. Choose the alignment type: **Euclidean** (rotation and shift, the default), **Affine** (adds scale and shear) or **Homography** (adds perspective). The tool also sets the **Feature detector** (ORB, fast; SIFT, more robust), **Minimum matches** and **Max features**. If an image cannot be aligned, for example because too few features match, the tool shows a warning for that image. With **Pass images that fail to align to the next block** checked (the default), its preview is the incoming image unchanged and in a run it goes to the next block as is (unaligned); uncheck it to leave such images out of the next blocks instead (the canvas badge then reads "N images left out"). Either way the run completes, and the run status shows how many images had warnings with the reason for each. You see this before running too: when you close the Align tool, VISTA checks every selected image (nothing is saved), the Align block on the canvas gets an amber "N images not aligned" badge, and selecting it shows a compact warning under the block summary listing those images (the list scrolls when it is long; hover a name for the reason). If you change the image selection afterwards, open and close the tool again to re-check. After a run, the same cues show which images the run could not align; Run Example, which processes only the example image, keeps the warnings about the other images. If the check itself cannot run, the Align panel says why. The cues stay after you reload the page, as long as the Align settings, the blocks before it and the selected images are unchanged; otherwise close the Align tool again to re-check. By default the reference is the Input Images example; the **Reference image** dropdown names that image ("name (Input Images example)") and keeps following the example if you change it. Picking an image in the dropdown, or clicking **Use this image as reference**, fixes the reference to that image; **Show reference** returns to it.
- **Crop** removes everything outside a crop box. The first box you draw (or type as left, top, right and bottom edges in pixels) is the **default box**, used for every image; it is drawn dashed, and editing it changes it for all images that use it. Edges beyond a smaller image are clipped to it. To treat one image differently, go to it with the arrows and pick **Own box** (starts as a copy of the default; drawn solid amber; only this image changes) or **No crop** (this image is passed through uncropped). **Use default box** puts the image back on the default, and **Make this the default** turns an image's own box into the default. With no default box, images without their own box are not cropped. The line under the settings shows how many images use the default and how many have overrides.
- **Resize** sets an exact width and height in pixels and works like Crop: a default size applies to every image, and any image can override it. For the image shown, choose **Use default size**, **Own size** (starts as a copy of the default) or **No resize**; the width and height fields edit whichever size that image uses, and their heading says which ("Default size (px), used by N images" or "This image's size (px)"). Until a default is entered, images without an override are not resized. **Make this the default** turns an image's own size into the default, **Clear default** removes it, and a line under the fields counts how images are resized. Workflows saved with the earlier "Same size for all images" setting open with that size as the default. With **Lock aspect ratio** on, typing one side fills in the other and each image keeps its own proportions, so images of different shapes still differ in height; uncheck it to make every image exactly the same size.

Overlays and detections produced after these blocks are mapped back onto the original image, so they line up with it in the Inspection view.

## Metadata

Metadata allows you to attach custom key-value information to projects and images.

### Project Metadata

**Adding Project Metadata:**
1. Navigate to project
2. Click "Manage Metadata"
3. Add key-value pairs
4. Click "Save"

**Use Cases:**
- Dataset versioning: `version: 2.1`
- Project settings: `target_resolution: 1920x1080`
- Tracking: `data_source: camera_array_3`
- Custom attributes: `season: winter`

### Image Metadata

**Adding Image Metadata:**
1. Navigate to image detail view
2. Click "Edit Metadata"
3. Add key-value pairs
4. Click "Save"

**Use Cases:**
- Camera settings: `iso: 400`, `aperture: f/2.8`
- Location: `latitude: 40.7128`, `longitude: -74.0060`
- Context: `temperature: 22C`, `humidity: 65%`
- Quality: `focus_score: 0.92`

### Searching by Metadata

If your deployment supports it:

1. Click "Advanced Search"
2. Add metadata filters (e.g., `location: Building A`)
3. View matching results

### Bulk Metadata Operations

**Apply to Multiple Images:**
1. Select images in gallery view
2. Click "Edit Metadata"
3. Add key-value pairs
4. Click "Apply to Selected"

This is useful for:
- Adding batch information to multiple images
- Tagging images from the same session
- Adding context to related images

### Metadata Best Practices

**Good Metadata:**
- Use consistent key names (e.g., always `camera` not sometimes `cam`)
- Use standard formats for dates (ISO 8601: `2024-01-15`)
- Be specific: `location: Building A, Floor 2, Room 201`
- Document your metadata schema

**Keys to Avoid:**
- Special characters in key names
- Very long key names
- Duplicate keys (will overwrite)

## API Keys

API keys allow programmatic access to the application for automation and integration.

### What are API Keys?

API keys authenticate requests from scripts, applications, or automated pipelines without requiring interactive login.

**Use Cases:**
- Automated image uploads
- Batch classification
- Data export scripts
- Integration with other tools
- CI/CD pipelines

### Creating API Keys

1. Click on your profile or settings
2. Select "API Keys"
3. Click "Create New API Key"
4. Enter:
   - **Name:** Descriptive name (e.g., "Upload Script", "CI Pipeline")
   - **Expiration:** Optional expiration date
5. Click "Create"
6. **Important:** Copy and save the API key immediately - it won't be shown again

### Using API Keys

**With curl:**
```bash
curl -H "X-API-Key: your-api-key-here" \
  https://your-app.example.com/api/projects
```

**With Python:**
```python
import requests

headers = {"X-API-Key": "your-api-key-here"}
response = requests.get("https://your-app.example.com/api/projects", headers=headers)
projects = response.json()
```

**With JavaScript:**
```javascript
const response = await fetch('/api/projects', {
  headers: {
    'X-API-Key': 'your-api-key-here'
  }
});
const projects = await response.json();
```

### Managing API Keys

**Viewing Keys:**
- See all your active API keys
- View name, creation date, last used
- Cannot view the key value after creation

**Revoking Keys:**
1. Click "Revoke" next to the key
2. Confirm revocation
3. The key will immediately stop working

**Best Practices:**
- Create separate keys for different purposes
- Use descriptive names
- Revoke unused keys
- Rotate keys periodically
- Never commit keys to version control
- Store keys securely (environment variables, secrets manager)

### API Key Security

- Treat API keys like passwords
- Don't share keys between users or systems
- If a key is compromised, revoke it immediately
- Monitor key usage for unusual activity
- Set expiration dates for temporary needs

### API Documentation

For detailed API documentation:
1. Navigate to https://your-app.example.com/docs
2. View interactive API documentation (Swagger UI)
3. Test endpoints directly in the browser
4. See request/response formats

Alternative documentation:
- ReDoc: https://your-app.example.com/redoc

## Best Practices

### Organization

**Project Structure:**
- Create separate projects for different datasets or purposes
- Use descriptive names that explain the project's purpose
- Add detailed descriptions to help team members understand the project
- Use metadata to track versions and settings

**Image Naming:**
- Use consistent naming conventions
- Include relevant information in filenames
- Avoid special characters
- Keep filenames reasonably short

**Classification Strategy:**
- Plan your classification schema before starting
- Keep class names clear and unambiguous
- Document what each class means
- Use a consistent taxonomy across related projects

### Collaboration

**Communication:**
- Use comments to document findings
- Be specific and actionable
- Respond to team members' questions
- Share context that might not be obvious

**Access Control:**
- Only add users to projects they need
- Use groups to manage access efficiently
- Review access periodically

### Data Quality

**Before Upload:**
- Check image quality (focus, lighting, resolution)
- Remove duplicates
- Verify file formats are supported
- Consider resizing very large images

**During Classification:**
- Be consistent with label application
- Review unclear cases with team
- Document edge cases
- Periodically review and correct classifications

**Regular Maintenance:**
- Review and clean up old projects
- Remove deleted images that are no longer needed
- Archive completed projects
- Update documentation and metadata

### Performance

**For Large Projects:**
- Use filtering to work with subsets of images
- Delete or archive old images you don't need
- Use pagination when viewing galleries
- Consider splitting very large projects

**Upload Efficiency:**
- Use bulk upload for multiple images
- Upload during off-peak hours if possible
- Check file sizes before upload
- Use wired connection for large uploads

### Security

**Personal Responsibility:**
- Log out when finished
- Don't share your API keys
- Report suspicious activity
- Use strong authentication (when applicable)

**Data Protection:**
- Don't upload sensitive personal information
- Follow your organization's data policies
- Verify project access is appropriate
- Report data breaches immediately

## Troubleshooting

### Common Issues

#### Images Not Loading

**Problem:** Images appear as broken links or don't display

**Solutions:**
- Refresh the page
- Check your internet connection
- Clear browser cache
- Try a different browser
- Contact administrator if problem persists

#### Can't Access a Project

**Problem:** Project doesn't appear in your list

**Solutions:**
- Verify you're a member of the project's group
- Check if the project was deleted
- Confirm with team members that the project exists
- Contact administrator to verify access

#### Upload Fails

**Problem:** Image upload doesn't complete

**Solutions:**
- Check file size (must be under limit)
- Verify file format is supported (JPG, PNG, GIF)
- Check internet connection
- Try a smaller image
- Clear browser cache and retry

#### Classifications Not Saving

**Problem:** Classifications disappear or don't save

**Solutions:**
- Check you have permission to classify
- Verify the class still exists
- Refresh the page and retry
- Check browser console for errors
- Contact administrator

#### Slow Performance

**Problem:** Application is slow or unresponsive

**Solutions:**
- Close unnecessary browser tabs
- Clear browser cache
- Try during off-peak hours
- Use filtering to reduce displayed items
- Check internet connection speed

#### Can't Delete Images

**Problem:** Delete button doesn't work or images won't delete

**Solutions:**
- Verify you have delete permission
- Check if images are already deleted (soft delete)
- Refresh the page
- Try from image detail view instead of gallery
- Contact administrator if needed

### Error Messages

**"401 Unauthorized"**
- You're not logged in or session expired
- Solution: Log in again

**"403 Forbidden"**
- You don't have permission for this action
- Solution: Contact administrator or project owner

**"404 Not Found"**
- The resource (project, image) doesn't exist or was deleted
- Solution: Verify the URL or go back to home page

**"413 Payload Too Large"**
- File is too large
- Solution: Compress image or upload smaller file

**"500 Internal Server Error"**
- Server-side error
- Solution: Refresh page, if persists contact administrator

### Getting Help

**Documentation:**
1. Check this user guide
2. Review tooltips in the application
3. Check FAQ (if available)

**Support:**
1. Contact your team lead or project administrator
2. Submit a support ticket through your organization's system
3. Include:
   - What you were trying to do
   - What happened instead
   - Error messages (take screenshot)
   - Browser and OS information

**Best Practices for Reporting Issues:**
- Be specific about the problem
- Include steps to reproduce
- Provide screenshots when helpful
- Note when the problem started
- Mention if it works in other browsers

## Tips & Tricks

### Keyboard Shortcuts

- **Arrow Keys** - Navigate between images in detail view
- **Escape** - Close modals or return to previous view
- **Ctrl/Cmd + Click** - Select multiple images
- **Shift + Click** - Select range of images

### Quick Actions

- **Double-click image** - View full screen
- **Right-click image** - Download or copy URL
- **Drag and drop** - Upload images
- **Click outside modal** - Close modal

### Filtering & Search

- Combine multiple filters for precise results
- Use wildcards in search (if supported): `image*.jpg`
- Save commonly used filters (if feature available)
- Clear filters to see all images again

### Workflow Optimization

**For Classification Tasks:**
1. Set up all classes first
2. Use keyboard shortcuts for navigation
3. Use bulk classification for obvious cases
4. Mark unclear cases for team review
5. Do a final review pass

**For Quality Control:**
1. Filter by "Not Classified"
2. Review each image systematically
3. Use comments for questions
4. Mark issues with specific classification
5. Track progress with metadata

**For Collaboration:**
1. Establish team conventions
2. Use consistent classification names
3. Comment on edge cases
4. Regular team sync meetings
5. Document decisions in project metadata

## Glossary

- **Project** - Top-level container for organizing related images
- **Image** - Individual photo or visual file in a project
- **Classification** - Label or category applied to an image
- **Class** - A type of classification (e.g., "Approved", "Cat", "Defect")
- **Comment** - Text note added to an image by a user
- **Metadata** - Custom key-value data attached to projects or images
- **ML Analysis** - Machine learning analysis results displayed on images
- **Soft Delete** - Temporary deletion with recovery period
- **Hard Delete** - Permanent deletion that cannot be undone
- **API Key** - Authentication token for programmatic access
- **Group** - Set of users with access to specific projects
- **Annotation** - ML-detected feature (bounding box, segmentation, etc.)

## Additional Resources

- Admin Guide: See your administrator for technical setup information
- Developer Guide: For API integration and customization
- API Documentation: Available at `/docs` endpoint
- Organization Policies: Consult your organization's data handling policies

---

**Need Help?**

If you have questions not covered in this guide, contact your system administrator or team lead.

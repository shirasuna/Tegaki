/*
 * Tegaki - After Effects host script (ExtendScript / ES3).
 * Everything the panel needs from AE. Nothing here creates layers:
 * the only thing written into the project is comp markers (optional)
 * and one small id in the project XMP metadata.
 */
$.global.AENOTE = (function () {
    var XMP_NS = "http://ns.aetegaki.local/1.0/";
    var MARKER_KEY = "aetegaki";
    var OVERLAY_TAG = "aetegaki:";

    function esc(s) {
        s = String(s);
        var out = "", i, ch, code;
        for (i = 0; i < s.length; i++) {
            ch = s.charAt(i);
            code = s.charCodeAt(i);
            if (ch === "\\") { out += "\\\\"; }
            else if (ch === "\"") { out += "\\\""; }
            else if (code < 32 || code === 0x2028 || code === 0x2029) {
                out += "\\u" + ("0000" + code.toString(16)).slice(-4);
            } else { out += ch; }
        }
        return out;
    }
    function q(s) { return "\"" + esc(s) + "\""; }
    function fail(e) { return "{\"err\":" + q(e && e.toString ? e.toString() : e) + "}"; }

    // True when the project works in linear light (Linearize Working Space, or a
    // linear working space such as ACEScg). Frames saved from such a project hold
    // linear values and look dark until they are encoded for the screen.
    function isLinear() {
        try {
            var p = app.project;
            if (p.linearizeWorkingSpace) { return true; }
            if (/linear|acescg|scene/i.test(String(p.workingSpace || ""))) { return true; }
        } catch (e) {}
        return false;
    }
    function findComp(id) {
        try {
            var it = app.project.itemByID(id);
            if (it && it instanceof CompItem) { return it; }
        } catch (e) {}
        return null;
    }
    function activeComp() {
        var it = app.project.activeItem;
        return (it && it instanceof CompItem) ? it : null;
    }
    function startFrame(c) {
        try {
            if (typeof c.displayStartFrame === "number") { return c.displayStartFrame; }
        } catch (e) {}
        return Math.round(c.displayStartTime / c.frameDuration);
    }

    // Find our own marker on the given frame. Returns key index or 0.
    function findMarker(mp, time, half) {
        var i, v, p;
        for (i = 1; i <= mp.numKeys; i++) {
            if (Math.abs(mp.keyTime(i) - time) <= half) {
                try {
                    v = mp.keyValue(i);
                    p = v.getParameters();
                    if (p && p[MARKER_KEY] === "1") { return i; }
                } catch (e) {}
            }
        }
        return 0;
    }
    // Markers the user made (everything that is not ours), as a JSON array of
    // [frame, comment]. The panel shows them and uses them as cut boundaries.
    function userMarkers(c) {
        var out = "", i, v, p, mine, cnt = 0;
        try {
            var mp = c.markerProperty, fd = c.frameDuration;
            for (i = 1; i <= mp.numKeys && cnt < 300; i++) {
                v = mp.keyValue(i);
                mine = false;
                try { p = v.getParameters(); mine = !!(p && p[MARKER_KEY] === "1"); } catch (e1) {}
                if (!mine) {
                    out += (cnt ? "," : "") + "[" + Math.round(mp.keyTime(i) / fd) + "," + q(v.comment) + "]";
                    cnt++;
                }
            }
        } catch (e) {}
        return "[" + out + "]";
    }
    // Comp background colour as "[r,g,b]" (0-255).
    function bgColor(c) {
        try {
            var b = c.bgColor;
            return "[" + Math.round(b[0] * 255) + "," + Math.round(b[1] * 255) + "," + Math.round(b[2] * 255) + "]";
        } catch (e) { return "[0,0,0]"; }
    }
    function foreignMarkerAt(mp, time, half) {
        var i;
        for (i = 1; i <= mp.numKeys; i++) {
            if (Math.abs(mp.keyTime(i) - time) <= half) { return true; }
        }
        return false;
    }

    return {
        // Polled by the panel. lastId: comp to fall back to when focus is elsewhere.
        state: function (lastId) {
            try {
                var p = app.project;
                var path = p.file ? p.file.fsName : "";
                var c = activeComp() || (lastId ? findComp(lastId) : null);
                var s = "{\"proj\":" + q(path) + ",\"n\":" + p.numItems + ",\"lin\":" + (isLinear() ? "true" : "false") + ",\"bpc\":" + (p.bitsPerChannel || 8) + ",\"comp\":";
                if (!c) {
                    s += "null";
                } else {
                    s += "{\"id\":" + c.id +
                        ",\"name\":" + q(c.name) +
                        ",\"w\":" + c.width +
                        ",\"h\":" + c.height +
                        ",\"par\":" + c.pixelAspect +
                        ",\"fps\":" + c.frameRate +
                        ",\"frames\":" + Math.round(c.duration / c.frameDuration) +
                        ",\"start\":" + startFrame(c) +
                        ",\"frame\":" + Math.round(c.time / c.frameDuration) +
                        ",\"bg\":" + bgColor(c) +
                        ",\"um\":" + userMarkers(c) + "}";
                }
                return s + "}";
            } catch (e) { return fail(e); }
        },

        setFrame: function (id, frame) {
            try {
                var c = findComp(id);
                if (!c) { return fail("comp not found"); }
                var max = Math.round(c.duration / c.frameDuration) - 1;
                if (frame < 0) { frame = 0; }
                if (frame > max) { frame = max; }
                c.time = frame * c.frameDuration;
                return "ok";
            } catch (e) { return fail(e); }
        },

        // Renders one frame of the comp to a PNG. The file may appear slightly
        // after this returns, so the panel waits for it.
        saveFrame: function (id, frame, path) {
            try {
                var c = findComp(id);
                if (!c) { return fail("comp not found"); }
                var f = new File(path);
                if (f.parent && !f.parent.exists) { f.parent.create(); }
                if (f.exists) { f.remove(); }
                c.saveFrameToPng(frame * c.frameDuration, f);
                return "ok";
            } catch (e) { return fail(e); }
        },

        // label === "" removes our marker on that frame, otherwise adds / updates it.
        syncMarker: function (id, frame, label, color) {
            try {
                var c = findComp(id);
                if (!c) { return fail("comp not found"); }
                var mp = c.markerProperty;
                var fd = c.frameDuration, t = frame * fd, half = fd * 0.5;
                var k = findMarker(mp, t, half);
                if (label === "") {
                    if (k) {
                        app.beginUndoGroup("Tegaki marker");
                        mp.removeKey(k);
                        app.endUndoGroup();
                    }
                    return "ok";
                }
                if (k) {
                    if (mp.keyValue(k).comment === label) { return "ok"; } // the label text also carries the done mark
                } else if (foreignMarkerAt(mp, t, half)) {
                    return "skip"; // never overwrite a marker the user made
                }
                var mv = new MarkerValue(label);
                var params = {};
                params[MARKER_KEY] = "1";
                mv.setParameters(params);
                try { mv.label = color || 1; } catch (e1) {}
                app.beginUndoGroup("Tegaki marker");
                mp.setValueAtTime(k ? mp.keyTime(k) : t, mv);
                app.endUndoGroup();
                return "ok";
            } catch (e) { return fail(e); }
        },

        clearMarkers: function (id) {
            try {
                var c = findComp(id);
                if (!c) { return fail("comp not found"); }
                var mp = c.markerProperty, i, p, hit = [];
                for (i = mp.numKeys; i >= 1; i--) {
                    try {
                        p = mp.keyValue(i).getParameters();
                        if (p && p[MARKER_KEY] === "1") { hit.push(i); }
                    } catch (e1) {}
                }
                if (hit.length) {
                    app.beginUndoGroup("Tegaki markers");
                    for (i = 0; i < hit.length; i++) { mp.removeKey(hit[i]); }
                    app.endUndoGroup();
                }
                return "ok";
            } catch (e) { return fail(e); }
        },

        // Shows the notes inside AE: one guide layer in the comp, pointing at a
        // precomp that holds one still per note. Each still lasts from its note's
        // frame until the next note (the last one until the end of the comp).
        // frames / files / ends: parallel arrays sorted by frame. ends[i] is the
        // frame where that note stops showing (-1 = end of comp). Empty = remove it all.
        syncOverlay: function (id, frames, files, ends) {
            var c = findComp(id);
            if (!c) { return fail("comp not found"); }
            app.beginUndoGroup("Tegaki overlay");
            try {
                var tag = OVERLAY_TAG + id, pre = null, folder = null, sub = null, i, it, L, src, key, f;
                for (i = 1; i <= app.project.numItems; i++) {
                    it = app.project.item(i);
                    if (it instanceof CompItem && it.comment === tag) { pre = it; }
                    else if (it instanceof FolderItem && it.comment === OVERLAY_TAG + "folder") { folder = it; }
                    else if (it instanceof FolderItem && it.comment === OVERLAY_TAG + "dir:" + id) { sub = it; }
                }
                var byPath = {}, used = {};
                if (pre) {
                    for (i = pre.numLayers; i >= 1; i--) {
                        L = pre.layer(i);
                        src = L.source;
                        if (src && src instanceof FootageItem && src.file) { byPath[src.file.fsName.toLowerCase()] = src; }
                        L.locked = false;
                        L.remove();
                    }
                }
                if (!frames.length) {
                    for (i = c.numLayers; i >= 1; i--) {
                        L = c.layer(i);
                        if (pre && L.source === pre) { L.locked = false; L.remove(); }
                    }
                    for (key in byPath) { if (byPath.hasOwnProperty(key)) { byPath[key].remove(); } }
                    if (pre) { pre.remove(); }
                    if (sub && sub.numItems === 0) { sub.remove(); }
                    if (folder && folder.numItems === 0) { folder.remove(); }
                    return "ok";
                }
                if (!folder) {
                    folder = app.project.items.addFolder("Tegaki");
                    folder.comment = OVERLAY_TAG + "folder";
                }
                // Project panel: Tegaki / <comp name> / (precomp + its stills)
                if (!sub) {
                    sub = app.project.items.addFolder(c.name);
                    sub.comment = OVERLAY_TAG + "dir:" + id;
                }
                if (sub.name !== c.name) { sub.name = c.name; }
                if (sub.parentFolder !== folder) { sub.parentFolder = folder; }
                if (!pre) {
                    pre = app.project.items.addComp("Tegaki_" + c.name, c.width, c.height, c.pixelAspect, c.duration, c.frameRate);
                    pre.comment = tag;
                } else {
                    if (pre.width !== c.width) { pre.width = c.width; }
                    if (pre.height !== c.height) { pre.height = c.height; }
                    if (pre.pixelAspect !== c.pixelAspect) { pre.pixelAspect = c.pixelAspect; }
                    if (pre.frameRate !== c.frameRate) { pre.frameRate = c.frameRate; }
                    if (pre.duration !== c.duration) { pre.duration = c.duration; }
                }
                if (pre.name !== "Tegaki_" + c.name) { pre.name = "Tegaki_" + c.name; }
                if (pre.parentFolder !== sub) { pre.parentFolder = sub; }
                var fd = pre.frameDuration, io;
                for (i = 0; i < frames.length; i++) {
                    f = new File(files[i]);
                    key = f.fsName.toLowerCase();
                    src = byPath[key];
                    if (src) {
                        try { src.mainSource.reload(); } catch (e1) {}
                    } else {
                        io = new ImportOptions(f);
                        try { io.sequence = false; } catch (e2) {}
                        src = app.project.importFile(io);
                        byPath[key] = src;
                    }
                    if (src.parentFolder !== sub) { src.parentFolder = sub; }
                    used[key] = true;
                    L = pre.layers.add(src);
                    L.startTime = 0;
                    L.inPoint = frames[i] * fd;
                    L.outPoint = (ends && ends[i] >= 0) ? Math.min(ends[i] * fd, pre.duration) : pre.duration;
                }
                for (key in byPath) {
                    if (byPath.hasOwnProperty(key) && !used[key]) { byPath[key].remove(); }
                }
                var mine = null;
                for (i = 1; i <= c.numLayers; i++) {
                    if (c.layer(i).source === pre) { mine = c.layer(i); break; }
                }
                if (!mine) {
                    var sel = c.selectedLayers;
                    mine = c.layers.add(pre);
                    mine.name = "Tegaki";
                    mine.guideLayer = true;
                    mine.selected = false;
                    for (i = 0; i < sel.length; i++) { sel[i].selected = true; }
                } else {
                    mine.locked = false;
                }
                mine.startTime = 0;
                mine.inPoint = 0;
                mine.outPoint = c.duration;
                mine.locked = true;
                return "ok";
            } catch (e) {
                return fail(e);
            } finally {
                app.endUndoGroup();
            }
        },

        // Lets the user pick a notes file. Returns its path, or "" when cancelled.
        pickFile: function (start) {
            try {
                var seed = start ? new File(start + "/notes.aenotes.json") : null;
                var f = seed ? seed.openDlg("Tegaki", "Tegaki notes:*.json", false)
                             : File.openDialog("Tegaki", "Tegaki notes:*.json", false);
                return f ? f.fsName : "";
            } catch (e) { return ""; }
        },

        // Every comp of the project (not the precomps this panel made): {"list":[[id,name,w,h],...]}
        comps: function () {
            try {
                var out = "", n = 0, i, it;
                for (i = 1; i <= app.project.numItems; i++) {
                    it = app.project.item(i);
                    if (it instanceof CompItem && String(it.comment).indexOf(OVERLAY_TAG) !== 0) {
                        out += (n++ ? "," : "") + "[" + it.id + "," + q(it.name) + "," + it.width + "," + it.height + "]";
                    }
                }
                return "{\"list\":[" + out + "]}";
            } catch (e) { return fail(e); }
        },

        // Lets the user pick a folder. Returns its path, or "" when cancelled.
        pickFolder: function (start) {
            try {
                var from = start ? new Folder(start) : null;
                var r = (from && from.exists) ? from.selectDlg("Tegaki") : Folder.selectDialog("Tegaki");
                return r ? r.fsName : "";
            } catch (e) { return ""; }
        },

        // Stable id stored in the project's XMP, so notes can follow the project
        // through "Save As" / "Increment and Save". Returns "" when absent.
        uid: function (create) {
            try {
                if (ExternalObject.AdobeXMPScript === undefined) {
                    ExternalObject.AdobeXMPScript = new ExternalObject("lib:AdobeXMPScript");
                }
                XMPMeta.registerNamespace(XMP_NS, "aetegaki");
                var x = new XMPMeta(app.project.xmpPacket);
                var v = x.getProperty(XMP_NS, "uid");
                if (v && String(v) !== "") { return String(v); }
                if (!create) { return ""; }
                var id = "", i;
                for (i = 0; i < 4; i++) {
                    id += Math.floor((1 + Math.random()) * 0x10000000).toString(16).substring(1);
                }
                x.setProperty(XMP_NS, "uid", id);
                app.project.xmpPacket = x.serialize();
                return id;
            } catch (e) { return ""; }
        }
    };
}());

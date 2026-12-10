using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Inklet;
using Inkloom;

public static class VaultStoreTests {
    static void Require(bool condition, string message) { if (!condition) throw new Exception(message); }
    static void Reject(Action action) { try { action(); } catch (IOException) { return; } throw new Exception("Expected rejection"); }
    static void VerifyWorkspaceCapture(string root) {
        var store = new FileStore(Path.Combine(root, "capture-profile")); var vault = new VaultStore(store);
        string folder = Path.Combine(root, "capture-vault"); Directory.CreateDirectory(folder); vault.SetVaultDirectory(folder);
        Require(vault.ScanRawFiles().Length == 0 && vault.ListReadingDocuments().Length == 0, "Empty raw directory fabricated documents");
        Require(!Directory.Exists(Path.Combine(folder, "raw")), "Read-only scan created raw directory");
        byte[] rawBytes = Encoding.ASCII.GetBytes("%PDF-1.4\nreader storage fixture\n%%EOF");
        vault.ImportRawFile("Reader.pdf", Convert.ToBase64String(rawBytes), "");
        string rawPath = Path.Combine(folder, "raw", "Reader.pdf");
        var raw = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ReadRawFile("raw/Reader.pdf")));
        Require(Convert.FromBase64String((string)raw["base64Data"]).SequenceEqual(rawBytes) && ((string)raw["sha256"]).Length == 64, "Raw reader altered bytes or omitted byte hash");
        Require(vault.ListReadingDocuments().Length == 1 && !store.Json.Serialize(vault.ListReadingDocuments()).Contains("base64Data"), "Document listing loaded binary contents");
        Reject(() => vault.ReadRawFile("raw/../Reader.pdf"));
        Reject(() => vault.ReadRawFile("outside/Reader.pdf"));
        Reject(() => vault.ReadRawFile("raw/missing.pdf"));
        Reject(() => vault.ImportRawFile("Reader.pdf", Convert.ToBase64String(new byte[] { 1, 2, 3 }), ""));
        Require(File.ReadAllBytes(rawPath).SequenceEqual(rawBytes), "Raw reading or conflicting import changed the source");
        Console.WriteLine("INKLOOM_READER_PASS empty-scan, read-only-bytes, metadata-list, boundary, missing, import-conflict");
        string source = "---\ntitle: Capture\ncategory: task\n---\n\n- [ ] Capture @due(2026-10-23)\n";
        string target = vault.CreateNoteFile("Capture receipt", "tasks", source, true); byte[] before = File.ReadAllBytes(target); string identity = vault.NoteId(target);
        Require(vault.CreateNoteFile("Capture receipt", "tasks", source, true) == target, "Identical capture retry created another file");
        Reject(() => vault.CreateNoteFile("Capture receipt", "tasks", source + "EXTERNAL", true));
        Require(File.ReadAllBytes(target).SequenceEqual(before) && vault.NoteId(target) == identity, "Capture retry modified the original");
        string longTitle = new string('n', 245 - Path.Combine(folder, "tasks").Length - 4);
        string longFile = vault.CreateNoteFile(longTitle, "tasks", source, true); Require(longFile.Length == 245 && File.ReadAllText(longFile) == source, "Capture temporary filename exceeded a valid destination path budget");
        Directory.CreateDirectory(Path.Combine(folder, "projects", "empty")); var state = new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(vault.DescribeVault(true));
        Require(state.Contains("projects/empty"), "Empty directory missing from native hierarchy");
        Require(Directory.GetFiles(folder, "*.tmp", SearchOption.AllDirectories).Length == 0, "Capture left temporary output");
        Console.WriteLine("INKLOOM_CAPTURE_PASS exclusive-create, idempotent-retry, conflict, long-path, empty-folders");
    }
    static void VerifyFailedRenameRollback(string root, string mode) {
        var store = new FileStore(Path.Combine(root, mode + "-profile"));
        var vault = new VaultStore(store);
        string notes = Path.Combine(root, mode + "-vault"); Directory.CreateDirectory(notes); vault.SetVaultDirectory(notes);
        string first = Path.Combine(notes, "First.md"); string referring = Path.Combine(notes, "Ref.md"); string target = Path.Combine(notes, "Next.md");
        File.WriteAllText(first, "# First\r\n", new UTF8Encoding(true)); File.WriteAllText(referring, "[[First]]\r\n", new UTF8Encoding(false));
        File.WriteAllText(first + ".inklet.json", "{\"marks\":[]}", new UTF8Encoding(false)); byte[] marksBefore = File.ReadAllBytes(first + ".inklet.json");
        byte[] firstBefore = File.ReadAllBytes(first); byte[] referringBefore = File.ReadAllBytes(referring); string identity = vault.NoteId(first);
        var plan = new Dictionary<string, object> {
            {"path", first}, {"relativePath", "First.md"}, {"newRelativePath", "Next.md"},
            {"updates", new object[] {
                new Dictionary<string, object> { {"path", first}, {"expectedSource", "# First\n"}, {"source", "# Next\n"} },
                new Dictionary<string, object> { {"path", referring}, {"expectedSource", "[[First]]\n"}, {"source", "[[Next]]\n"} }
            }}
        };
        FileStream occupied = null;
        try {
            if (mode == "reference-lock") occupied = new FileStream(referring, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (mode == "annotations-lock") occupied = new FileStream(first + ".inklet.json", FileMode.Open, FileAccess.Read, FileShare.Read);
            vault.RenameCheckpoint = stage => {
                if (stage == "identity-moved" && mode == "identity-failure") throw new IOException("Injected failure after identity migration");
                if (stage == "files-written" && (mode == "rollback-lock" || mode == "external-edit")) {
                    File.WriteAllText(referring, "EXTERNAL_VERSION\n", new UTF8Encoding(false));
                    if (mode == "rollback-lock") occupied = new FileStream(referring, FileMode.Open, FileAccess.Read, FileShare.None);
                    throw new IOException("Injected failure before rename");
                }
            };
            Reject(() => vault.ApplyRenamePlan(plan));
        } finally { if (occupied != null) occupied.Dispose(); }
        bool pending = mode == "rollback-lock" || mode == "external-edit";
        Require(firstBefore.SequenceEqual(File.ReadAllBytes(first)), "Rollback stopped before restoring an independent file");
        Require(pending ? File.ReadAllText(referring) == "EXTERNAL_VERSION\n" : referringBefore.SequenceEqual(File.ReadAllBytes(referring)), "Rollback replaced external content or lost the original reference");
        Require(!File.Exists(target) && vault.NoteId(first) == identity, "Failed rename changed file name or identity");
        Require(!File.Exists(target + ".inklet.json") && marksBefore.SequenceEqual(File.ReadAllBytes(first + ".inklet.json")), "Rollback lost annotations");
        Require(vault.PendingRecovery().Length == (pending ? 1 : 0), "Rollback terminal state is inaccurate");
        Require(new VaultStore(store).PendingRecovery().Length == (pending ? 1 : 0), "Rollback state changed after reopening the profile");
        string journal = Directory.GetDirectories(Path.Combine(store.DataDirectory, "rename-journals")).Single();
        Require(File.Exists(Path.Combine(journal, "ROLLED_BACK")) == !pending && !File.Exists(Path.Combine(journal, "COMMITTED")), "Rollback has an incorrect terminal journal marker");
        Require(Directory.GetFiles(journal, "*.bak").Length == 3, "Rollback discarded original backups");
        if (pending) Require(File.ReadAllText(Path.Combine(journal, "recovery.json")).Contains("\"state\":\"pending\""), "Incomplete rollback has no recovery report");
        Console.WriteLine("INKLOOM_ROLLBACK_PASS " + mode);
    }
    static void VerifySourceSnapshotProtection(string root, bool rename) {
        string mode = rename ? "rename-snapshot" : "update-snapshot";
        var store = new FileStore(Path.Combine(root, mode + "-profile")); var vault = new VaultStore(store);
        string notes = Path.Combine(root, mode + "-vault"); Directory.CreateDirectory(notes); vault.SetVaultDirectory(notes);
        string file = Path.Combine(notes, "First.md"); File.WriteAllText(file, "# First\n", new UTF8Encoding(true));
        vault.SourceVerifiedCheckpoint = path => File.WriteAllText(path, "EXTERNAL_AFTER_VERIFICATION\r\n", new UTF8Encoding(true));
        if (rename) {
            var plan = new Dictionary<string, object> { {"path", file}, {"relativePath", "First.md"}, {"newRelativePath", "Next.md"}, {"updates", new object[] {
                new Dictionary<string, object> { {"path", file}, {"expectedSource", "# First\n"}, {"source", "# Next\n"} }
            }} };
            Reject(() => vault.ApplyRenamePlan(plan));
        } else Reject(() => vault.UpdateFileSource(file, "# Replacement\n", "# First\n"));
        Require(File.ReadAllText(file) == "EXTERNAL_AFTER_VERIFICATION\r\n", "Write overwrote a change after source verification");
        Require(File.ReadAllBytes(file).Take(3).SequenceEqual(new byte[] {239,187,191}), "Rejected write changed the external BOM");
        Require(!File.Exists(Path.Combine(notes, "Next.md")), "Rejected snapshot check still renamed the note");
        Console.WriteLine("INKLOOM_SNAPSHOT_PASS " + mode);
    }
    static void VerifyFailedVaultSwitch(string root) {
        var store = new FileStore(Path.Combine(root, "switch-profile")); var vault = new VaultStore(store);
        string original = Path.Combine(root, "switch-original"); Directory.CreateDirectory(original);
        string note = Path.Combine(original, "Original.md"); File.WriteAllText(note, "# Original\n"); vault.SetVaultDirectory(original);
        string originalId = vault.VaultId; string noteId = vault.NoteId(note); vault.ToggleStarred(note);
        string broken = Path.Combine(root, "switch-broken"); Directory.CreateDirectory(broken);
        string registry = Path.Combine(store.DataDirectory, "vaults", VaultStore.StableNoteId(broken), "identity.json"); Directory.CreateDirectory(Path.GetDirectoryName(registry)); File.WriteAllText(registry, "{");
        Reject(() => vault.SetVaultDirectory(broken));
        Require(vault.CurrentVaultPath == original && vault.VaultId == originalId && vault.NoteId(note) == noteId, "Failed vault switch changed the active identity or directory");
        Require(store.Json.Serialize(vault.DescribeVault()).Contains("\"starred\":true"), "Failed vault switch lost starred state");
        string next = Path.Combine(root, "switch-next"); Directory.CreateDirectory(next);
        using (var occupied = new FileStream(Path.Combine(store.DataDirectory, "vault-state.json"), FileMode.Open, FileAccess.Read, FileShare.Read)) Reject(() => vault.SetVaultDirectory(next));
        Require(vault.CurrentVaultPath == original && new VaultStore(store).CurrentVaultPath == original, "Failed vault state persistence changed the current or reopened directory");
        Console.WriteLine("INKLOOM_VAULT_SWITCH_PASS registry-failure, state-write-failure");
    }
    static void VerifyRecoveryManager(string root) {
        var store = new FileStore(Path.Combine(root, "recovery-profile")); var vault = new VaultStore(store);
        string notes = Path.Combine(root, "recovery-vault"); Directory.CreateDirectory(notes); vault.SetVaultDirectory(notes);
        string first = Path.Combine(notes, "First.md"); string referring = Path.Combine(notes, "Ref.md"); string target = Path.Combine(notes, "Next.md");
        File.WriteAllText(first, "# First\r\n", new UTF8Encoding(true)); File.WriteAllText(referring, "[[First]]\r\n", new UTF8Encoding(false));
        File.WriteAllText(first + ".inklet.json", "{\"marks\":[]}", new UTF8Encoding(false));
        byte[] original = File.ReadAllBytes(first); byte[] reference = File.ReadAllBytes(referring); string identity = vault.NoteId(first);
        var plan = new Dictionary<string, object> { {"path", first}, {"relativePath", "First.md"}, {"newRelativePath", "Next.md"}, {"updates", new object[] {
            new Dictionary<string, object> { {"path", first}, {"expectedSource", "# First\n"}, {"source", "# Next\n"} },
            new Dictionary<string, object> { {"path", referring}, {"expectedSource", "[[First]]\n"}, {"source", "[[Next]]\n"} }
        }} };
        vault.ApplyRenamePlan(plan);
        string journal = Directory.GetDirectories(Path.Combine(store.DataDirectory, "rename-journals")).Single(); string id = Path.GetFileName(journal);
        File.Delete(Path.Combine(journal, "COMMITTED"));
        var preview = vault.PreviewRecovery(id); Require(preview.canRestore && preview.files.Count == 2, "Applied uncommitted transaction has no recovery preview");
        Require(!store.Json.Serialize(preview).Contains("\"original\"") && !store.Json.Serialize(preview).Contains("\"journal\""), "Recovery preview exposed internal backup payloads");
        byte[] updatedReference = File.ReadAllBytes(referring); File.WriteAllText(referring, "EXTERNAL\n");
        Reject(() => vault.RestoreRecovery(id, preview.token)); Require(File.Exists(target) && File.ReadAllText(referring) == "EXTERNAL\n", "Stale preview changed files");
        Require(!vault.PreviewRecovery(id).canRestore, "External changes did not block recovery"); File.WriteAllBytes(referring, updatedReference);
        string other = Path.Combine(root, "recovery-other"); Directory.CreateDirectory(other); vault.SetVaultDirectory(other);
        Require(!vault.PreviewRecovery(id).canRestore, "Recovery crossed the current vault boundary"); vault.SetVaultDirectory(notes);
        string manifestPath = Path.Combine(journal, "plan.json"); byte[] manifest = File.ReadAllBytes(manifestPath);
        var parsed = store.Json.Deserialize<VaultStore.RecoveryJournal>(File.ReadAllText(manifestPath));
        string backupPath = Path.Combine(journal, parsed.files[0].backup); byte[] backup = File.ReadAllBytes(backupPath); File.WriteAllText(backupPath, "damaged");
        Require(!vault.PreviewRecovery(id).canRestore, "Corrupt backup accepted"); File.WriteAllBytes(backupPath, backup);
        parsed.files[0].backup = "../outside.bak"; File.WriteAllText(manifestPath, store.Json.Serialize(parsed));
        Require(!vault.PreviewRecovery(id).canRestore, "Escaping backup path accepted"); File.WriteAllBytes(manifestPath, manifest);
        parsed = store.Json.Deserialize<VaultStore.RecoveryJournal>(File.ReadAllText(manifestPath)); parsed.format = 0; File.WriteAllText(manifestPath, store.Json.Serialize(parsed));
        Require(!vault.PreviewRecovery(id).canRestore, "Legacy recovery log was writable"); File.WriteAllBytes(manifestPath, manifest);
        preview = vault.PreviewRecovery(id);
        using (var occupied = new FileStream(referring, FileMode.Open, FileAccess.Read, FileShare.Read)) Reject(() => vault.RestoreRecovery(id, preview.token));
        Require(vault.PendingRecovery().Length == 1 && File.Exists(first), "Interrupted recovery lost its pending state");
        preview = vault.PreviewRecovery(id); Require(preview.canRestore, "Partially completed recovery cannot be retried safely"); vault.RestoreRecovery(id, preview.token);
        Require(original.SequenceEqual(File.ReadAllBytes(first)) && reference.SequenceEqual(File.ReadAllBytes(referring)) && !File.Exists(target), "Recovery did not restore original bytes and name");
        Require(File.Exists(first + ".inklet.json") && vault.NoteId(first) == identity && vault.PendingRecovery().Length == 0, "Recovery lost annotations, identity or terminal state");
        Reject(() => vault.RestoreRecovery(id, preview.token));
        Require(Directory.GetFiles(journal, "*.bak").Length == 3, "Recovery deleted backups");
        for (int index = 0; index < 27; index++) {
            string entry = Path.Combine(Path.GetDirectoryName(journal), Guid.NewGuid().ToString("N")); Directory.CreateDirectory(entry); File.WriteAllBytes(Path.Combine(entry, "plan.json"), manifest);
        }
        var firstPage = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ListRecovery(0, 25, "pending")));
        var secondPage = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ListRecovery(25, 25, "pending")));
        Require(Convert.ToInt32(firstPage["total"]) == 27 && ((System.Collections.IEnumerable)firstPage["items"]).Cast<object>().Count() == 25 && ((System.Collections.IEnumerable)secondPage["items"]).Cast<object>().Count() == 2, "Recovery pagination hid pending history");
        Console.WriteLine("INKLOOM_RECOVERY_PASS preview, stale-token, external-edit, cross-vault, corrupt-backup, boundary, legacy, interrupted-retry, identity, pagination");
    }
    static void VerifyStartupPreferences(string root) {
        var store = new FileStore(Path.Combine(root, "startup-profile")); var vault = new VaultStore(store);
        string notes = Path.Combine(root, "startup-vault"); Directory.CreateDirectory(notes);
        string first = Path.Combine(notes, "Alpha.md"); string second = Path.Combine(notes, "Beta.md");
        File.WriteAllText(first, "# Alpha\n"); File.WriteAllText(second, "# Beta\n"); vault.SetVaultDirectory(notes);
        string secondId = vault.NoteId(second); vault.RememberActiveNote(second); vault.SetStartupPreference("last", null);
        Require(new VaultStore(store).ResolveStartupNote() == second, "Last note was not restored after reopening");
        vault.SetStartupPreference("note", secondId); string moved = Path.Combine(notes, "Moved.md"); File.Move(second, moved); vault.DescribeVault(true);
        Require(new VaultStore(store).ResolveStartupNote() == moved, "Fixed startup note did not follow permanent identity after move");
        File.Delete(moved); Require(new VaultStore(store).ResolveStartupNote() == first, "Missing startup note did not fall back safely");
        vault.SetStartupPreference("blank", null); Require(new VaultStore(store).ResolveStartupNote() == null, "Blank startup mode opened a note");
        Reject(() => vault.SetStartupPreference("note", "foreign-note"));
        string registry = Path.Combine(store.DataDirectory, "vaults", VaultStore.StableNoteId(notes), "identity.json");
        using (var occupied = new FileStream(registry, FileMode.Open, FileAccess.Read, FileShare.Read)) Reject(() => vault.SetStartupPreference("first", null));
        Require(store.Json.Serialize(vault.WorkspacePreferences()).Contains("\"startupMode\":\"blank\""), "Failed preference save changed memory state");
        string other = Path.Combine(root, "startup-other"); Directory.CreateDirectory(other); vault.SetVaultDirectory(other);
        Require(store.Json.Serialize(vault.WorkspacePreferences()).Contains("\"startupMode\":\"first\""), "Startup mode leaked to another vault");
        vault.SetVaultDirectory(notes); Require(store.Json.Serialize(vault.WorkspacePreferences()).Contains("\"startupMode\":\"blank\""), "Returning to vault lost its preference");
        vault.ForgetRecentVault(other); Require(Directory.Exists(other) && !store.Json.Serialize(vault.WorkspacePreferences()).Contains(other.Replace("\\", "\\\\")), "Removing recent entry deleted files or kept the entry");
        for (int index = 0; index < 14; index++) { string recent = Path.Combine(root, "recent-" + index); Directory.CreateDirectory(recent); vault.SetVaultDirectory(recent); }
        vault.SetVaultDirectory(Path.Combine(root, "recent-13"));
        var preferences = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.WorkspacePreferences()));
        Require(((System.Collections.IEnumerable)preferences["recentVaults"]).Cast<object>().Count() == 12, "Recent vault limit or deduplication failed");
        Directory.Delete(Path.Combine(root, "recent-13")); var reopened = new VaultStore(store);
        Require(reopened.CurrentVaultPath != Path.Combine(root, "recent-13") && Directory.Exists(reopened.CurrentVaultPath), "Missing recent vault did not fall back to a usable directory");
        Require(store.Json.Serialize(reopened.WorkspacePreferences()).Contains("\"available\":false"), "Missing directory disappeared from recent history");
        Console.WriteLine("INKLOOM_STARTUP_PASS recent-vaults, last-note, fixed-note-id, blank, missing-fallback, per-vault, failed-save, bounded-history, missing-vault");
    }
    public static int Main(string[] arguments) {
        if (arguments.Length >= 3 && arguments[0] == "--crash-rename") return RunCrashRename(arguments[1], arguments[2]);
        string root = Path.Combine(Path.GetTempPath(), "InkloomNative-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try {
            var store = new FileStore(Path.Combine(root, "profile"));
            var vault = new VaultStore(store);
            string notes = Path.Combine(root, "vault"); Directory.CreateDirectory(notes);
            vault.SetVaultDirectory(notes);
            string first = Path.Combine(notes, "First.md"); string referring = Path.Combine(notes, "Ref.md");
            File.WriteAllText(first, "# First\r\n", new UTF8Encoding(true));
            File.WriteAllText(referring, "[[First]]\r\n", new UTF8Encoding(false));
            byte[] before = File.ReadAllBytes(first);
            string permanentId = vault.NoteId(first);
            Require(permanentId == new VaultStore(store).NoteId(first), "Note identity changed across sessions");
            Reject(() => vault.UpdateFileSource(first, "lost", "stale"));
            Require(before.SequenceEqual(File.ReadAllBytes(first)), "Stale write modified file");
            Reject(() => vault.SafeNotePath(Path.Combine(root, "vault-other", "bad.md")));
            Reject(() => vault.SafeNotePath("../bad.md"));
            vault.UpdateFileSource(first, "# First\nBody\n", "# First\n");
            vault.Invalidate(first, true);
            Require(vault.NoteId(first) == permanentId, "Atomic replacement notification changed identity");
            using (var watcher = new FileSystemWatcher(notes)) {
                watcher.NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite;
                watcher.Deleted += (sender, change) => vault.Invalidate(change.FullPath, true);
                watcher.Created += (sender, change) => vault.Invalidate(change.FullPath);
                watcher.Renamed += (sender, change) => vault.Invalidate(null);
                watcher.EnableRaisingEvents = true;
                for (int attempt = 0; attempt < 5; attempt++) {
                    vault.UpdateFileSource(first, "# First\nBody\n", "# First\nBody\n");
                    vault.DescribeVault(); Require(vault.NoteId(first) == permanentId, "Real replacement events changed identity");
                }
            }
            byte[] updated = File.ReadAllBytes(first);
            Require(updated.Take(3).SequenceEqual(new byte[] {239,187,191}), "BOM lost");
            Require(File.ReadAllText(first).Contains("\r\n"), "CRLF lost");
            var updates = new object[] {
                new Dictionary<string, object> { {"path", first}, {"expectedSource", "# First\nBody\n"}, {"source", "# First\nBody\n"} },
                new Dictionary<string, object> { {"path", referring}, {"expectedSource", "[[First]]\n"}, {"source", "[[Next]]\n"} }
            };
            var plan = new Dictionary<string, object> { {"path", first}, {"relativePath", "First.md"}, {"newRelativePath", "Next.md"}, {"updates", updates} };
            File.WriteAllText(referring, "external\n");
            Reject(() => vault.ApplyRenamePlan(plan));
            Require(File.Exists(first) && !File.Exists(Path.Combine(notes, "Next.md")), "Conflict moved source");
            File.WriteAllText(referring, "[[First]]\r\n");
            File.WriteAllText(first + ".inklet.json", "{\"marks\":[]}");
            vault.ApplyRenamePlan(plan);
            Require(vault.NoteId(Path.Combine(notes, "Next.md")) == permanentId, "Rename changed permanent identity");
            Require(!File.Exists(first) && File.Exists(Path.Combine(notes, "Next.md")), "Rename missing");
            Require(File.ReadAllText(referring) == "[[Next]]\r\n", "Reference write or CRLF failed");
            Require(File.ReadAllText(Path.Combine(notes, "Next.md.inklet.json")) == "{\"marks\":[]}", "Annotations lost");
            Require(Directory.GetFiles(Path.Combine(store.DataDirectory, "rename-journals"), "COMMITTED", SearchOption.AllDirectories).Length == 1, "Journal not committed");
            string movedFolder = Path.Combine(notes, "moved"); Directory.CreateDirectory(movedFolder);
            string movedFile = Path.Combine(movedFolder, "Next.md"); File.Move(Path.Combine(notes, "Next.md"), movedFile);
            vault.DescribeVault(true);
            Require(vault.NoteId(movedFile) == permanentId, "External move changed permanent identity");
            string duplicate = Path.Combine(notes, "Next.md"); File.WriteAllText(duplicate, "different\n");
            Require(vault.NoteId(duplicate) != permanentId, "Same-name notes share identity");
            string deletedId = vault.NoteId(duplicate); File.Delete(duplicate); vault.DescribeVault(true);
            File.WriteAllText(duplicate, "recreated\n"); Require(vault.NoteId(duplicate) != deletedId, "Recreated file inherited deleted identity");
            vault.ToggleStarred(duplicate);
            string otherVault = Path.Combine(root, "other-vault"); Directory.CreateDirectory(otherVault); File.WriteAllText(Path.Combine(otherVault, "Next.md"), "other\n");
            vault.SetVaultDirectory(otherVault);
            Require(store.Json.Serialize(vault.DescribeVault()).Contains("\"starred\":false"), "Stars leaked across vaults");
            vault.SetVaultDirectory(notes);
            File.WriteAllBytes(Path.Combine(notes, "Bad.md"), new byte[] { 255, 254, 40, 0 });
            var scan = store.Json.Serialize(vault.DescribeVault(true));
            Require(scan.Contains("Bad.md") && scan.Contains("\"incomplete\":true"), "Invalid encoding was silently accepted");
            VerifyWorkspaceCapture(root);
            foreach (string mode in new[] { "reference-lock", "annotations-lock", "identity-failure", "rollback-lock", "external-edit" }) VerifyFailedRenameRollback(root, mode);
            VerifySourceSnapshotProtection(root, false); VerifySourceSnapshotProtection(root, true);
            VerifyFailedVaultSwitch(root);
            VerifyRecoveryManager(root);
            VerifyStartupPreferences(root);
            VerifyPortableIdentity(root);
            VerifyPortableVectorSqlite(root);
            VerifyVaultAssetMediaRoundTrip(root);
            VerifyMcpClientConfigRoundTrip(root);
            VerifyReleaseDeltaUpgraderRoundTrip(root);
            VerifyLoopbackClipperGatewayRoundTrip(root);
            VerifyZeroKnowledgeCasStoreRoundTrip(root);
            VerifyCompanionPwaBundleRoundTrip(root);
            VerifyPublishGardenBundleRoundTrip(root);
            VerifyTeamCanonBundleRoundTrip(root);
            VerifyAclDenial(root);
            VerifyCrashRecovery(root);
            if (arguments.Length > 0) VerifyCrossVolumeIdentity(root, arguments[0]);
            VerifyWatcherOverflow(root);
            var integrityStore = new FileStore(Path.Combine(root, "scan-integrity-profile")); var integrityVault = new VaultStore(integrityStore);
            string integrityDirectory = Path.Combine(root, "scan-integrity"); Directory.CreateDirectory(integrityDirectory); integrityVault.SetVaultDirectory(integrityDirectory);
            string integrityNote = Path.Combine(integrityDirectory, "Probe.md"); File.WriteAllText(integrityNote, "# Before\n", new UTF8Encoding(false));
            integrityVault.DescribeVault(); DateTime stamp = File.GetLastWriteTimeUtc(integrityNote);
            File.WriteAllText(integrityNote, "# After!\n", new UTF8Encoding(false)); File.SetLastWriteTimeUtc(integrityNote, stamp);
            Require(integrityStore.Json.Serialize(integrityVault.DescribeVault()).Contains("After!"), "Same-size same-timestamp external edit was hidden by the scan cache");
            Require(integrityStore.Json.Serialize(integrityVault.DescribeVault(false, true)).Contains("After!") && VaultStore.DefaultSourceByteLimit == 192L * 1024L * 1024L, "Trusted scan cache or 192MB sourceByteLimit failed");
            Console.WriteLine("INKLOOM_SCAN_PASS same-size-same-timestamp");
            Console.WriteLine("INKLOOM_NATIVE_STORAGE_PASS stale-write, boundary, BOM, CRLF, batch-conflict, rename, journal");
            return 0;
        } catch (Exception error) { Console.Error.WriteLine(error); return 1; }
        finally { try { Directory.Delete(root, true); } catch {} }
    }
    static void VerifyPortableIdentity(string root) {
        string source = Path.Combine(root, "portable-source"); string destination = Path.Combine(root, "portable-destination"); Directory.CreateDirectory(source); Directory.CreateDirectory(destination);
        string sourceNote = Path.Combine(source, "Note.md"); File.WriteAllText(sourceNote, "# Portable\r\n", new UTF8Encoding(true)); File.Copy(sourceNote, Path.Combine(destination, "Note.md"));
        var firstStore = new FileStore(Path.Combine(root, "portable-profile-a")); var first = new VaultStore(firstStore); first.SetVaultDirectory(source); string originalId = first.NoteId(sourceNote); first.ToggleStarred(sourceNote); first.SetStartupPreference("note", originalId);
        string json = firstStore.Json.Serialize(first.ExportIdentity());
        var secondStore = new FileStore(Path.Combine(root, "portable-profile-b")); var second = new VaultStore(secondStore); second.SetVaultDirectory(destination); string target = Path.Combine(destination, "Note.md"); byte[] before = File.ReadAllBytes(target);
        var preview = second.PreviewIdentity(json); Require(preview.canImport, "Matching copied vault did not validate for identity migration");
        File.WriteAllText(target, "changed"); Reject(() => second.ImportIdentity(json, preview.token)); File.WriteAllBytes(target, before);
        preview = second.PreviewIdentity(json); second.ImportIdentity(json, preview.token);
        Require(second.NoteId(target) == originalId && second.VaultId == first.VaultId && before.SequenceEqual(File.ReadAllBytes(target)), "Identity migration changed content or failed to preserve identities");
        Require(secondStore.Json.Serialize(second.DescribeVault()).Contains("\"starred\":true") && second.ResolveStartupNote() == target, "Identity migration lost stars or startup note");
        var malformed = first.ExportIdentity(); malformed.notes.Add(malformed.notes[0]); Require(!second.PreviewIdentity(firstStore.Json.Serialize(malformed)).canImport, "Duplicate portable identity was accepted");
        malformed = first.ExportIdentity(); malformed.notes[0].relativePath = "../outside.md"; Require(!second.PreviewIdentity(firstStore.Json.Serialize(malformed)).canImport, "Portable identity escaped vault boundary");
        Console.WriteLine("INKLOOM_MIGRATION_PASS copied-vault, cross-profile, hash-match, stale-preview, stable-id, stars, startup, duplicate, boundary");
    }

    static void VerifyPortableVectorSqlite(string root) {
        var store = new FileStore(Path.Combine(root, "sqlite-vec-profile"));
        var vault = new VaultStore(store);
        string folder = Path.Combine(root, "sqlite-vec-vault");
        Directory.CreateDirectory(folder);
        File.WriteAllText(Path.Combine(folder, "Topic.md"), "# Topic\n\nPortable vector note.\n", new UTF8Encoding(false));
        vault.SetVaultDirectory(folder);

        // Reject invalid non-SQLite3 header
        Reject(() => vault.WritePortableVectorSqlite(Convert.ToBase64String(new byte[128])));

        // Build valid 4096-byte SQLite format 3 header payload
        byte[] sqliteBytes = new byte[4096];
        byte[] magic = Encoding.ASCII.GetBytes("SQLite format 3\0");
        Array.Copy(magic, 0, sqliteBytes, 0, magic.Length);
        sqliteBytes[16] = 0x10; sqliteBytes[17] = 0x00; // 4096 page size

        vault.WritePortableVectorSqlite(Convert.ToBase64String(sqliteBytes));
        Require(File.Exists(Path.Combine(folder, ".inkloom", "vector-index.sqlite")), "Portable SQLite vector file was not written");

        // Ensure .inkloom directory is ignored during Vault folder/note enumeration
        string stateJson = store.Json.Serialize(vault.DescribeVault(true));
        Require(!stateJson.Contains(".inkloom"), ".inkloom hidden directory leaked into vault folder/note tree");

        var readRes = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ReadPortableVectorSqlite()));
        Require((bool)readRes["exists"] && Convert.FromBase64String((string)readRes["base64Data"]).SequenceEqual(sqliteBytes), "Portable SQLite vector round-trip altered bytes");
        Console.WriteLine("INKLOOM_PORTABLE_SQLITE_PASS atomic-write, magic-guard, hidden-folder-ignored, roundtrip");
    }

    static void VerifyVaultAssetMediaRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "anki-media-profile"));
        var vault = new VaultStore(store);
        string folder = Path.Combine(root, "anki-media-vault");
        Directory.CreateDirectory(folder);
        vault.SetVaultDirectory(folder);

        byte[] pngBytes = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82 };
        byte[] wavBytes = Encoding.ASCII.GetBytes("RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00");
        byte[] oggBytes = Encoding.ASCII.GetBytes("OggS\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00");

        var savedPng = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            vault.SaveVaultAsset("assets/anki-media/diagram.png", Convert.ToBase64String(pngBytes))));
        var savedWav = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            vault.SaveVaultAsset("assets/anki-media/pronounce.wav", Convert.ToBase64String(wavBytes))));
        var savedOgg = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            vault.SaveVaultAsset("assets/anki-media/voice.ogg", Convert.ToBase64String(oggBytes))));

        Require(((string)savedPng["sha256"]).Length == 64 && (string)savedWav["ext"] == ".wav" && (string)savedOgg["ext"] == ".ogg",
            "SaveVaultAsset failed to return SHA-256 or audio extension");
        Require(vault.ScanVaultAssets().Length == 3, "ScanVaultAssets did not index image + wav + ogg media files");

        var readPng = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ReadVaultAsset("assets/anki-media/diagram.png")));
        var readOgg = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ReadVaultAsset("assets/anki-media/voice.ogg")));
        Require(Convert.FromBase64String((string)readPng["base64Data"]).SequenceEqual(pngBytes) && (string)readPng["mimeType"] == "image/png",
            "ReadVaultAsset altered PNG bytes or MIME");
        Require(Convert.FromBase64String((string)readOgg["base64Data"]).SequenceEqual(oggBytes) && (string)readOgg["mimeType"] == "audio/ogg",
            "ReadVaultAsset altered OGG bytes or MIME");

        Reject(() => vault.ReadVaultAsset("../outside.png"));
        Reject(() => vault.ReadVaultAsset("assets/anki-media/../../outside.png"));
        Reject(() => vault.ReadVaultAsset("assets/anki-media/evil.exe"));
        Reject(() => vault.SaveVaultAsset("assets/anki-media/evil.js", Convert.ToBase64String(new byte[] { 1, 2 })));

        var del = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            vault.DeleteVaultAssets(new[] { "assets/anki-media/diagram.png", "assets/anki-media/pronounce.wav" })));
        Require((int)del["deletedCount"] == 2 && vault.ScanVaultAssets().Length == 1, "DeleteVaultAssets atomic cleanup failed");
        Console.WriteLine("INKLOOM_ANKI_MEDIA_NATIVE_PASS save, read-bytes, sha256, audio-exts, boundary, delete");
    }

    static void VerifyMcpClientConfigRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "mcp-client-profile"));
        var vault = new VaultStore(store);
        string folder = Path.Combine(root, "mcp-client-vault");
        Directory.CreateDirectory(folder);
        vault.SetVaultDirectory(folder);

        // 1. Fresh creation + rollback removes created file cleanly
        var initStatus = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ReadMcpClientConfigStatus("vscode", "vault")));
        Require(!(bool)initStatus["exists"], "Initial MCP client config fabricated file");
        string firstJson = "{\n  \"servers\": {\n    \"inkloom-vault\": { \"type\": \"stdio\", \"command\": \"node\", \"args\": [\"server.mjs\"] }\n  }\n}";
        var writeNew = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.WriteMergedMcpClientConfig("vscode", "vault", firstJson, "")));
        Require((bool)writeNew["saved"] && !(bool)writeNew["existedBefore"], "Fresh MCP config write failed");
        var rollNew = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.RollbackMcpClientConfig("vscode", "vault")));
        Require((bool)rollNew["rolledBack"] && (string)rollNew["mode"] == "deleted-created" && !File.Exists(Path.Combine(folder, ".vscode", "mcp.json")),
            "Rollback of newly created MCP config did not remove created file");

        // 2. Existing third-party config backup + stale sha256 guard + rollback restores exact bytes
        string claudeDir = Path.Combine(store.DataDirectory, "mcp-clients", "Claude");
        Directory.CreateDirectory(claudeDir);
        string claudeFile = Path.Combine(claudeDir, "claude_desktop_config.json");
        string origClaude = "{\n  \"mcpServers\": {\n    \"filesystem\": { \"command\": \"npx\", \"args\": [\"fs\"] }\n  }\n}\n";
        File.WriteAllText(claudeFile, origClaude, new UTF8Encoding(false));
        byte[] origBytes = File.ReadAllBytes(claudeFile);

        var statusBefore = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.ReadMcpClientConfigStatus("claude", "profile")));
        string beforeSha = (string)statusBefore["sha256"];
        Reject(() => vault.WriteMergedMcpClientConfig("claude", "profile", "not-json", beforeSha));
        Reject(() => vault.WriteMergedMcpClientConfig("claude", "profile", firstJson, "0000000000000000000000000000000000000000000000000000000000000000"));

        string mergedClaude = "{\n  \"mcpServers\": {\n    \"filesystem\": { \"command\": \"npx\", \"args\": [\"fs\"] },\n    \"inkloom-vault\": { \"command\": \"node\", \"args\": [\"mcp.mjs\"] }\n  }\n}";
        var writeExisting = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.WriteMergedMcpClientConfig("claude", "profile", mergedClaude, beforeSha)));
        Require((bool)writeExisting["saved"] && (bool)writeExisting["existedBefore"] && File.ReadAllText(claudeFile).Contains("inkloom-vault"),
            "Merged MCP config write did not persist");

        var rollExisting = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.RollbackMcpClientConfig("claude", "profile")));
        Require((bool)rollExisting["rolledBack"] && (string)rollExisting["mode"] == "restored-backup" && File.ReadAllBytes(claudeFile).SequenceEqual(origBytes),
            "Rollback of existing MCP config did not restore exact original bytes");

        Reject(() => vault.ReadMcpClientConfigStatus("vscode", "../escape"));
        Console.WriteLine("INKLOOM_MCP_CONFIG_NATIVE_PASS create-rollback, backup-restore, stale-sha-guard, invalid-json-reject, scope-boundary");
    }

    static string Sha256HexLower(byte[] bytes) {
        using (var sha = SHA256.Create()) {
            return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        }
    }

    static string BuildTestManifestJson(FileStore store, string version, Tuple<string, byte[]>[] files) {
        var sorted = files.OrderBy(f => f.Item1, StringComparer.Ordinal).ToArray();
        var lines = new List<string> {
            "schema=inkloom.release-manifest/v1",
            "version=" + version,
            "releaseName=Inkloom-" + version,
            "fileCount=" + sorted.Length
        };
        var entries = new List<Dictionary<string, object>>();
        foreach (var item in sorted) {
            string sha = Sha256HexLower(item.Item2);
            lines.Add(item.Item1 + "|" + item.Item2.Length + "|" + sha);
            entries.Add(new Dictionary<string, object> {
                { "path", item.Item1 },
                { "bytes", item.Item2.Length },
                { "sha256", sha }
            });
        }
        string payloadSha = Sha256HexLower(Encoding.UTF8.GetBytes(String.Join("\n", lines)));
        var manifest = new Dictionary<string, object> {
            { "schema", "inkloom.release-manifest/v1" },
            { "version", version },
            { "releaseName", "Inkloom-" + version },
            { "fileCount", sorted.Length },
            { "payloadSha256", payloadSha },
            { "files", entries.ToArray() }
        };
        return store.Json.Serialize(manifest);
    }

    static byte[] BuildZipArchiveBytes(Tuple<string, byte[]>[] entries) {
        using (var ms = new MemoryStream()) {
            using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, true)) {
                foreach (var entry in entries) {
                    var ze = zip.CreateEntry(entry.Item1, CompressionLevel.Optimal);
                    using (var s = ze.Open()) {
                        s.Write(entry.Item2, 0, entry.Item2.Length);
                    }
                }
            }
            return ms.ToArray();
        }
    }

    static void VerifyReleaseDeltaUpgraderRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "release-upgrade-profile"));
        var vault = new VaultStore(store);
        string vaultDir = Path.Combine(root, "release-upgrade-vault");
        Directory.CreateDirectory(vaultDir);
        string userNote = Path.Combine(vaultDir, "UserNote.md");
        byte[] origNoteBytes = Encoding.UTF8.GetBytes("# My Private Vault Note\nDo not touch.\n");
        File.WriteAllBytes(userNote, origNoteBytes);
        vault.SetVaultDirectory(vaultDir);

        // Prepare simulated local-llm/models/*.gguf warehouse
        string localLlmRoot = Path.Combine(root, "release-local-llm");
        string modelsDir = Path.Combine(localLlmRoot, "models");
        Directory.CreateDirectory(modelsDir);
        string ggufPath = Path.Combine(modelsDir, "qwen2.5-0.5b-instruct-q4_k_m.gguf");
        byte[] origGgufBytes = Encoding.ASCII.GetBytes("GGUF\x00\x03-SIMULATED-LOCAL-WEIGHTS-DO-NOT-TOUCH");
        File.WriteAllBytes(ggufPath, origGgufBytes);

        // Prepare initial v5.7.0 install staging folder
        string stageDir = Path.Combine(root, "release-stage-target");
        Directory.CreateDirectory(stageDir);
        byte[] exe570 = Encoding.ASCII.GetBytes("MZ-INKLOOM-5.7.0");
        byte[] dllShared = Encoding.ASCII.GetBytes("WEBVIEW2-LOADER-UNCHANGED-BINARY-PAYLOAD");
        byte[] obsoleteDoc = Encoding.UTF8.GetBytes("Old 5.7.0 file");
        File.WriteAllBytes(Path.Combine(stageDir, "Inkloom.exe"), exe570);
        File.WriteAllBytes(Path.Combine(stageDir, "WebView2Loader.dll"), dllShared);
        File.WriteAllBytes(Path.Combine(stageDir, "OLD-NOTE.txt"), obsoleteDoc);
        string manifest570 = BuildTestManifestJson(store, "5.7.0", new[] {
            Tuple.Create("Inkloom.exe", exe570),
            Tuple.Create("OLD-NOTE.txt", obsoleteDoc),
            Tuple.Create("WebView2Loader.dll", dllShared)
        });
        File.WriteAllText(Path.Combine(stageDir, "release-manifest.json"), manifest570, new UTF8Encoding(false));

        // 1. Inspect Authenticode on unsigned test binary + Windows signed system binary
        var unsignedAuth = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            VaultStore.InspectBinaryAuthenticodeStatus(Path.Combine(stageDir, "Inkloom.exe"))));
        Require(!(bool)unsignedAuth["hasCertificate"] && (string)unsignedAuth["authenticodeStatus"] == "NotSigned",
            "Unsigned test binary was misclassified as signed");
        string kernel32 = Path.Combine(Environment.SystemDirectory, "kernel32.dll");
        if (File.Exists(kernel32)) {
            var sysAuth = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
                VaultStore.InspectBinaryAuthenticodeStatus(kernel32)));
            Require((bool)sysAuth["exists"], "System binary probe failed");
        }

        // 2. Build compact v5.8.0 delta bundle (omitting unchanged WebView2Loader.dll)
        byte[] exe580 = Encoding.ASCII.GetBytes("MZ-INKLOOM-5.8.0-UPGRADED");
        byte[] guide580 = Encoding.UTF8.GetBytes("# Upgrade Guide 5.8.0\n");
        string manifest580 = BuildTestManifestJson(store, "5.8.0", new[] {
            Tuple.Create("Inkloom.exe", exe580),
            Tuple.Create("WebView2Loader.dll", dllShared),
            Tuple.Create("docs/UPGRADE.md", guide580)
        });
        byte[] deltaZip = BuildZipArchiveBytes(new[] {
            Tuple.Create("release-manifest.json", Encoding.UTF8.GetBytes(manifest580)),
            Tuple.Create("delta-meta.json", Encoding.UTF8.GetBytes("{\"schema\":\"inkloom.release-delta/v1\"}")),
            Tuple.Create("payload/Inkloom.exe", exe580),
            Tuple.Create("payload/docs/UPGRADE.md", guide580)
        });

        var applied = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            vault.ApplyStagedOfflineDeltaZip(deltaZip, stageDir, localLlmRoot)));
        Require((bool)applied["applied"] && (string)applied["bundleKind"] == "delta", "Delta zip apply did not report applied");
        Require(Convert.ToInt32(applied["unchangedCount"]) == 1 &&
                Convert.ToInt32(applied["updatedCount"]) == 1 &&
                Convert.ToInt32(applied["addedCount"]) == 1 &&
                Convert.ToInt32(applied["obsoleteRemovedCount"]) == 1,
                "Delta file counts mismatch");
        Require(File.ReadAllBytes(Path.Combine(stageDir, "Inkloom.exe")).SequenceEqual(exe580), "Updated Inkloom.exe bytes mismatch");
        Require(File.ReadAllBytes(Path.Combine(stageDir, "WebView2Loader.dll")).SequenceEqual(dllShared), "Unchanged WebView2Loader.dll altered");
        Require(File.Exists(Path.Combine(stageDir, "docs", "UPGRADE.md")), "Added docs/UPGRADE.md missing");
        Require(!File.Exists(Path.Combine(stageDir, "OLD-NOTE.txt")), "Obsolete file was not cleaned");
        Require(File.ReadAllBytes(ggufPath).SequenceEqual(origGgufBytes) && File.ReadAllBytes(userNote).SequenceEqual(origNoteBytes),
            "GGUF weights or user vault note was modified during delta apply");

        // 3. Reject malicious package attempting to overwrite models/*.gguf or tampered SHA-256
        byte[] badPayload = Encoding.ASCII.GetBytes("TAMPERED");
        byte[] tamperedZip = BuildZipArchiveBytes(new[] {
            Tuple.Create("release-manifest.json", Encoding.UTF8.GetBytes(manifest580)),
            Tuple.Create("delta-meta.json", Encoding.UTF8.GetBytes("{\"schema\":\"inkloom.release-delta/v1\"}")),
            Tuple.Create("payload/Inkloom.exe", badPayload),
            Tuple.Create("payload/docs/UPGRADE.md", guide580)
        });
        Reject(() => vault.ApplyStagedOfflineDeltaZip(tamperedZip, Path.Combine(root, "tampered-stage"), localLlmRoot));

        // 4. Atomic rollback restores exact v5.7.0 bytes including obsolete file and removes v5.8.0 added file
        var rolled = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            vault.RollbackStagedOfflineDelta(stageDir, localLlmRoot)));
        Require((bool)rolled["rolledBack"] && (bool)rolled["ggufIntact"], "Rollback failed");
        Require(File.ReadAllBytes(Path.Combine(stageDir, "Inkloom.exe")).SequenceEqual(exe570), "Rollback did not restore v5.7.0 Inkloom.exe");
        Require(File.ReadAllBytes(Path.Combine(stageDir, "OLD-NOTE.txt")).SequenceEqual(obsoleteDoc), "Rollback did not restore obsolete v5.7.0 file");
        Require(!File.Exists(Path.Combine(stageDir, "docs", "UPGRADE.md")), "Rollback left newly added v5.8.0 file");
        Require(File.ReadAllBytes(ggufPath).SequenceEqual(origGgufBytes), "GGUF weights altered during rollback");

        Console.WriteLine("INKLOOM_RELEASE_DELTA_NATIVE_PASS authenticode-probe, delta-apply, tamper-reject, atomic-rollback, gguf-preserved");
    }

    static string SendRawLoopbackHttp(int port, string rawRequest) {
        using (var client = new TcpClient("127.0.0.1", port))
        using (var stream = client.GetStream()) {
            byte[] reqBytes = Encoding.UTF8.GetBytes(rawRequest);
            stream.Write(reqBytes, 0, reqBytes.Length);
            stream.Flush();
            using (var ms = new MemoryStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = stream.Read(buf, 0, buf.Length)) > 0) {
                    ms.Write(buf, 0, n);
                }
                return Encoding.UTF8.GetString(ms.ToArray());
            }
        }
    }

    static void VerifyLoopbackClipperGatewayRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "clipper-profile"));
        var vault = new VaultStore(store);
        string vaultDir = Path.Combine(root, "clipper-vault");
        Directory.CreateDirectory(vaultDir);
        vault.SetVaultDirectory(vaultDir);

        // Verify DeleteRawFile boundary & clean removal
        vault.ImportRawFile("arxiv-clip-test.md", "", "# Test Clip\n");
        Require(File.Exists(Path.Combine(vaultDir, "raw", "arxiv-clip-test.md")), "ImportRawFile did not write raw/arxiv-clip-test.md");
        Reject(() => vault.DeleteRawFile("../outside.md"));
        Reject(() => vault.DeleteRawFile("notes/inside.md"));
        var delRaw = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(vault.DeleteRawFile("raw/arxiv-clip-test.md")));
        Require((bool)delRaw["deleted"] && !File.Exists(Path.Combine(vaultDir, "raw", "arxiv-clip-test.md")), "DeleteRawFile did not delete raw/arxiv-clip-test.md");

        using (var gateway = new LoopbackClipperGateway(store)) {
            var init = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(gateway.GetStatus()));
            Require(!(bool)init["running"] && (string)init["bindAddress"] == "127.0.0.1", "Gateway must default to stopped 127.0.0.1");

            var started = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(gateway.Start(0, false)));
            Require((bool)started["running"], "Gateway failed to start on loopback dynamic port");
            int port = Convert.ToInt32(started["port"]);
            string token = Convert.ToString(started["token"]);
            Require(port > 0 && token.StartsWith("ikl_clip_"), "Invalid bound port or token prefix");

            // 1. Health check
            string healthResp = SendRawLoopbackHttp(port,
                "GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nConnection: close\r\n\r\n");
            Require(healthResp.StartsWith("HTTP/1.1 200") && healthResp.Contains("\"readAccess\":false"), "Health endpoint failed");

            // 2. DNS rebinding Host spoofing -> 403
            string hostSpoofResp = SendRawLoopbackHttp(port,
                "POST /api/v1/clip HTTP/1.1\r\nHost: evil-rebind.invalid:" + port + "\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
            Require(hostSpoofResp.StartsWith("HTTP/1.1 403") && hostSpoofResp.Contains("INVALID_HOST_HEADER"), "DNS rebinding Host was not rejected with 403");

            // 3. Unauthorized Bearer token -> 401
            string badTokenBody = "{\"title\":\"Unauth\",\"html\":\"<p>No</p>\"}";
            int badLen = Encoding.UTF8.GetByteCount(badTokenBody);
            string unauthResp = SendRawLoopbackHttp(port,
                "POST /api/v1/clip HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nAuthorization: Bearer ikl_clip_000000000000000000000000000000000000\r\nContent-Type: application/json\r\nContent-Length: " + badLen + "\r\nConnection: close\r\n\r\n" + badTokenBody);
            Require(unauthResp.StartsWith("HTTP/1.1 401") && unauthResp.Contains("INVALID_TOKEN"), "Wrong Bearer token was not rejected with 401");

            // 4. Vault read attempt -> 404 (zero read exposure)
            string readProbeResp = SendRawLoopbackHttp(port,
                "GET /api/v1/notes HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nAuthorization: Bearer " + token + "\r\nConnection: close\r\n\r\n");
            Require(readProbeResp.StartsWith("HTTP/1.1 404"), "Vault read endpoint was not blocked with 404");

            // 5. CORS preflight OPTIONS -> 204
            string optionsResp = SendRawLoopbackHttp(port,
                "OPTIONS /api/v1/clip HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nConnection: close\r\n\r\n");
            Require(optionsResp.StartsWith("HTTP/1.1 204") && optionsResp.Contains("Access-Control-Allow-Private-Network: true"), "CORS preflight OPTIONS failed");

            // 6. Valid authorized arXiv clip -> 200 + queued + drained cleanly
            string clipBody = "{\"title\":\"arXiv 2604.01928\",\"url\":\"https://arxiv.org/abs/2604.01928\",\"html\":\"<article><h1>arXiv Test</h1><p>Body</p></article>\"}";
            int clipLen = Encoding.UTF8.GetByteCount(clipBody);
            string okResp = SendRawLoopbackHttp(port,
                "POST /api/v1/clip HTTP/1.1\r\nHost: 127.0.0.1:" + port + "\r\nAuthorization: Bearer " + token + "\r\nContent-Type: application/json\r\nContent-Length: " + clipLen + "\r\nConnection: close\r\n\r\n" + clipBody);
            Require(okResp.StartsWith("HTTP/1.1 200") && okResp.Contains("\"ok\":true"), "Authorized loopback clip POST failed: " + okResp);

            var drained = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(gateway.DrainQueue()));
            var items = ((System.Collections.IEnumerable)drained["items"]).Cast<Dictionary<string, object>>().ToArray();
            Require(items.Length == 1 && (string)items[0]["url"] == "https://arxiv.org/abs/2604.01928", "Drained clip queue missed expected payload");

            var stopped = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(gateway.Stop()));
            Require(!(bool)stopped["running"], "Gateway failed to stop cleanly");
        }

        Console.WriteLine("INKLOOM_CLIPPER_GATEWAY_NATIVE_PASS loopback-127.0.0.1, host-guard, csrf-token-401, zero-read-404, cors-pna, queue-drain, raw-delete");
    }

    static void VerifyZeroKnowledgeCasStoreRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "zkcas-profile"));
        var cas = new ZeroKnowledgeCasStore(store);

        // 1. Plaintext leakage boundary must be rejected
        string leakedJson = "{\"salt\":\"dGVzdA==\",\"encryptedManifest\":\"Y2lwaGVy\",\"notes\":[{\"source\":\"plain\"}]}";
        Reject(() => cas.PushBundle(leakedJson, "chan1", "local-cas", ""));

        // 2. Tampered chunk SHA-256 must be rejected
        string tamperedChunkJson = "{\"salt\":\"dGVzdA==\",\"encryptedManifest\":\"Y2lwaGVy\",\"manifestSha256\":\"1111\",\"cdcChunks\":{\"cdc-aaa111\":{\"chunkId\":\"cdc-aaa111\",\"iv\":\"aXY=\",\"ct\":\"Y3Qx\",\"cipherSha256\":\"0000000000000000000000000000000000000000000000000000000000000000\"}}}";
        Reject(() => cas.PushBundle(tamperedChunkJson, "chan1", "local-cas", ""));

        // 3. Valid FastCDC chunked bundle push + incremental chunk deduplication on 2nd push
        string ct1 = "Y2lwaGVydGV4dC1jaHVuay0x";
        string ct2 = "Y2lwaGVydGV4dC1jaHVuay0y";
        string sha1;
        string sha2;
        using (var sha = SHA256.Create()) {
            sha1 = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(ct1))).Replace("-", "").ToLowerInvariant();
            sha2 = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(ct2))).Replace("-", "").ToLowerInvariant();
        }

        string validBundle1 = "{\"schema\":\"inkloom.sync-e2ee-cdc/v1\",\"salt\":\"dGVzdA==\",\"encryptedManifest\":\"bWFuaWZlc3Qtenc=\",\"manifestSha256\":\"aaaa1111\",\"cdcChunks\":{\"cdc-1001\":{\"chunkId\":\"cdc-1001\",\"iv\":\"aXYx\",\"ct\":\"" + ct1 + "\",\"cipherSha256\":\"" + sha1 + "\"}}}";
        var push1 = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.PushBundle(validBundle1, "vault-alpha", "webdav", "")));
        Require((bool)push1["ok"] && Convert.ToInt32(push1["newlyWrittenChunks"]) == 1 && Convert.ToInt32(push1["deduplicatedChunks"]) == 0, "First CAS push did not write 1 new chunk");

        string validBundle2 = "{\"schema\":\"inkloom.sync-e2ee-cdc/v1\",\"salt\":\"dGVzdA==\",\"encryptedManifest\":\"bWFuaWZlc3QtenctMg==\",\"manifestSha256\":\"bbbb2222\",\"cdcChunks\":{\"cdc-1001\":{\"chunkId\":\"cdc-1001\",\"iv\":\"aXYx\",\"ct\":\"" + ct1 + "\",\"cipherSha256\":\"" + sha1 + "\"},\"cdc-1002\":{\"chunkId\":\"cdc-1002\",\"iv\":\"aXYy\",\"ct\":\"" + ct2 + "\",\"cipherSha256\":\"" + sha2 + "\"}}}";
        var push2 = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.PushBundle(validBundle2, "vault-alpha", "s3-sigv4", "")));
        Require((bool)push2["ok"] && Convert.ToInt32(push2["newlyWrittenChunks"]) == 1 && Convert.ToInt32(push2["deduplicatedChunks"]) == 1 && Convert.ToInt32(push2["totalStoredChunks"]) == 2, "Second CAS push did not deduplicate cdc-1001");

        var pulled = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.PullBundle("vault-alpha")));
        Require((bool)pulled["ok"] && (bool)pulled["exists"] && Convert.ToInt32(pulled["storedChunkCount"]) == 2, "PullBundle failed to rehydrate 2 stored CDC chunks");

        Console.WriteLine("INKLOOM_E2EE_CDC_CAS_NATIVE_PASS zero-plaintext-gate, sha256-tamper-reject, cdc-chunk-dedup, pull-rehydrate");
    }

    static void VerifyCompanionPwaBundleRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "companion-pwa-profile"));
        var cas = new ZeroKnowledgeCasStore(store);

        // 1. Missing core files or path traversal must be rejected
        Reject(() => cas.ExportCompanionPwaBundle(new Dictionary<string, object> { { "index.html", "<html/>" } }));
        Reject(() => cas.ExportCompanionPwaBundle(new Dictionary<string, object> {
            { "index.html", "<html/>" },
            { "manifest.webmanifest", "{}" },
            { "sw.js", "//" },
            { "../escape.js", "evil" }
        }));

        // 2. PRIV-001 confidential note leakage must be rejected
        Reject(() => cas.ExportCompanionPwaBundle(new Dictionary<string, object> {
            { "index.html", "<html>privacy: confidential</html>" },
            { "manifest.webmanifest", "{}" },
            { "sw.js", "//" }
        }));

        // 3. Valid offline-first Companion PWA bundle export & status check
        var files = new Dictionary<string, object> {
            { "index.html", "<!doctype html><html><body>Inkloom Companion PWA v6.4.0</body></html>" },
            { "manifest.webmanifest", "{\"name\":\"Inkloom Companion PWA\",\"display\":\"standalone\"}" },
            { "sw.js", "const CACHE_NAME = 'inkloom-companion-pwa-v6.4.0';" }
        };
        var exported = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.ExportCompanionPwaBundle(files, new Dictionary<string, object> { { "commuteCardCount", 3 } })));
        Require((bool)exported["ok"] && Convert.ToInt32(exported["writtenFiles"]) == 3, "ExportCompanionPwaBundle did not write 3 PWA files");

        var status = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.GetCompanionPwaStatus()));
        Require((bool)status["ok"] && (bool)status["exists"], "GetCompanionPwaStatus did not report existing PWA bundle");

        Console.WriteLine("INKLOOM_COMPANION_PWA_NATIVE_PASS bundle-export, priv001-confidential-gate, path-boundary, status-check");
    }

    static void VerifyPublishGardenBundleRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "publish-garden-profile"));
        var cas = new ZeroKnowledgeCasStore(store);

        // 1. Missing core files or path traversal must be rejected
        Reject(() => cas.ExportPublishGardenBundle(new Dictionary<string, object> { { "index.html", "<html/>" } }));
        Reject(() => cas.ExportPublishGardenBundle(new Dictionary<string, object> {
            { "index.html", "<html/>" },
            { "search-index.json", "{}" },
            { "garden-manifest.json", "{}" },
            { "../escape.html", "evil" }
        }));

        // 2. PRIV-001 confidential note leakage must be rejected
        Reject(() => cas.ExportPublishGardenBundle(new Dictionary<string, object> {
            { "index.html", "<html>privacy: confidential</html>" },
            { "search-index.json", "{}" },
            { "garden-manifest.json", "{}" }
        }));

        // 3. Valid multi-page static Digital Garden export, status & clean roundtrip
        var files = new Dictionary<string, object> {
            { ".nojekyll", "" },
            { "index.html", "<!doctype html><html><body>Inkloom Digital Garden v6.5.0</body></html>" },
            { "hover-cards.json", "{\"wiki--fsrs\":{\"title\":\"FSRS-5\"}}" },
            { "search-index.json", "{\"schema\":\"inkloom.publish-garden-search/v1\",\"docCount\":1}" },
            { "garden-manifest.json", "{\"schema\":\"inkloom.publish-garden-bundle/v1\",\"publishedPageCount\":1}" },
            { "notes/wiki--fsrs.html", "<!doctype html><html><body><h1>FSRS-5</h1></body></html>" }
        };
        var exported = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.ExportPublishGardenBundle(files, new Dictionary<string, object> { { "publishedPageCount", 1 } })));
        Require((bool)exported["ok"] && Convert.ToInt32(exported["writtenFiles"]) == 6, "ExportPublishGardenBundle did not write 6 garden files");

        var status = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.GetPublishGardenStatus()));
        Require((bool)status["ok"] && (bool)status["exists"], "GetPublishGardenStatus did not report existing garden bundle");

        var cleaned = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.CleanPublishGardenBundle()));
        Require((bool)cleaned["ok"] && (bool)cleaned["cleaned"], "CleanPublishGardenBundle failed");

        Console.WriteLine("INKLOOM_PUBLISH_GARDEN_NATIVE_PASS multi-page-export, priv001-confidential-gate, path-boundary, clean-roundtrip");
    }

    static void VerifyTeamCanonBundleRoundTrip(string root) {
        var store = new FileStore(Path.Combine(root, "team-canon-profile"));
        var cas = new ZeroKnowledgeCasStore(store);

        // 1. Missing schema or non-readOnly must be rejected
        Reject(() => cas.ExportTeamCanonBundle("{\"schema\":\"invalid\"}"));
        Reject(() => cas.ExportTeamCanonBundle("{\"schema\":\"inkloom.team-canon/v1\",\"readOnly\":false}"));

        // 2. PRIV-001 confidential note leakage must be rejected
        Reject(() => cas.ExportTeamCanonBundle("{\"schema\":\"inkloom.team-canon/v1\",\"readOnly\":true,\"entries\":[{\"source\":\"privacy: confidential\"}]}"));

        // 3. Valid signed read-only Team Canon export, status & unmount roundtrip
        string validBundle = "{\"schema\":\"inkloom.team-canon/v1\",\"canonVaultId\":\"team-canon-main\",\"canonTitle\":\"墨图团队标准知识母库\",\"canonVersion\":\"6.6.0\",\"readOnly\":true,\"entryCount\":1,\"entries\":[{\"canonId\":\"arch-spec\",\"title\":\"架构规范\",\"version\":\"2.1.0\",\"source\":\"# 架构规范\"}]}";
        var exported = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(
            cas.ExportTeamCanonBundle(validBundle, new Dictionary<string, object> { { "entryCount", 1 } })));
        Require((bool)exported["ok"] && (bool)exported["mounted"] && (bool)exported["readOnly"], "ExportTeamCanonBundle failed");
        Require(((string)exported["bundleSha256"]).Length == 64, "ExportTeamCanonBundle missing 64-char SHA-256");

        var status = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.GetTeamCanonStatus()));
        Require((bool)status["ok"] && (bool)status["mounted"] && (bool)status["readOnly"], "GetTeamCanonStatus did not report mounted read-only canon");

        var unmounted = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(cas.UnmountTeamCanonBundle()));
        Require((bool)unmounted["ok"] && (bool)unmounted["unmounted"], "UnmountTeamCanonBundle failed");

        Console.WriteLine("INKLOOM_TEAM_CANON_NATIVE_PASS signed-bundle-export, priv001-confidential-gate, readonly-enforced, unmount-roundtrip");
    }

    static void VerifyAclDenial(string root) {
        var store = new FileStore(Path.Combine(root, "acl-profile")); var vault = new VaultStore(store);
        string directory = Path.Combine(root, "acl-vault"); Directory.CreateDirectory(directory); string note = Path.Combine(directory, "Protected.md"); File.WriteAllText(note, "# Protected\n"); vault.SetVaultDirectory(directory);
        var original = File.GetAccessControl(note); var changed = File.GetAccessControl(note);
        var directoryOriginal = Directory.GetAccessControl(directory); var directoryChanged = Directory.GetAccessControl(directory);
        var identity = System.Security.Principal.WindowsIdentity.GetCurrent().User;
        changed.AddAccessRule(new System.Security.AccessControl.FileSystemAccessRule(identity, System.Security.AccessControl.FileSystemRights.WriteData | System.Security.AccessControl.FileSystemRights.AppendData | System.Security.AccessControl.FileSystemRights.Delete, System.Security.AccessControl.AccessControlType.Deny));
        directoryChanged.AddAccessRule(new System.Security.AccessControl.FileSystemAccessRule(identity, System.Security.AccessControl.FileSystemRights.CreateFiles | System.Security.AccessControl.FileSystemRights.DeleteSubdirectoriesAndFiles, System.Security.AccessControl.AccessControlType.Deny));
        try {
            File.SetAccessControl(note, changed); Directory.SetAccessControl(directory, directoryChanged); bool rejected = false;
            try { vault.UpdateFileSource(note, "# Overwritten\n", "# Protected\n"); } catch (IOException) { rejected = true; } catch (UnauthorizedAccessException) { rejected = true; }
            Require(rejected && File.ReadAllText(note) == "# Protected\n", "ACL denied write modified content or was reported successful");
        } finally { Directory.SetAccessControl(directory, directoryOriginal); File.SetAccessControl(note, original); }
        Console.WriteLine("INKLOOM_ACL_PASS temporary-file-write-deny-restored");
    }

    static int RunCrashRename(string root, string stage) {
        var store = new FileStore(Path.Combine(root, "profile")); var vault = new VaultStore(store);
        string directory = Path.Combine(root, "vault"); Directory.CreateDirectory(directory); vault.SetVaultDirectory(directory);
        string first = Path.Combine(directory, "First.md"); string referring = Path.Combine(directory, "Ref.md");
        File.WriteAllText(first, "# First\r\n", new UTF8Encoding(true)); File.WriteAllText(referring, "[[First]]\r\n", new UTF8Encoding(false)); File.WriteAllText(first + ".inklet.json", "{\"marks\":[]}"); vault.NoteId(first);
        vault.RenameCheckpoint = checkpoint => { if (checkpoint == stage) System.Diagnostics.Process.GetCurrentProcess().Kill(); };
        var plan = new Dictionary<string, object> { {"path", first}, {"relativePath", "First.md"}, {"newRelativePath", "Next.md"}, {"updates", new object[] {
            new Dictionary<string, object> { {"path", first}, {"expectedSource", "# First\n"}, {"source", "# Next\n"} },
            new Dictionary<string, object> { {"path", referring}, {"expectedSource", "[[First]]\n"}, {"source", "[[Next]]\n"} }
        }} };
        vault.ApplyRenamePlan(plan); return 3;
    }

    static void VerifyCrashRecovery(string root) {
        foreach (string stage in new[] { "files-written", "identity-moved" }) {
            string fixture = Path.Combine(root, "crash-" + stage); Directory.CreateDirectory(fixture);
            var start = new System.Diagnostics.ProcessStartInfo(System.Reflection.Assembly.GetExecutingAssembly().Location, "--crash-rename \"" + fixture + "\" " + stage) { UseShellExecute = false, CreateNoWindow = true };
            using (var process = System.Diagnostics.Process.Start(start)) { if (!process.WaitForExit(20000)) { process.Kill(); throw new Exception("Crash fixture did not exit"); } Require(process.ExitCode != 3, "Crash checkpoint was not reached"); }
            var store = new FileStore(Path.Combine(fixture, "profile")); var vault = new VaultStore(store);
            string journal = vault.PendingRecovery().Single(); string id = Path.GetFileName(journal); var preview = vault.PreviewRecovery(id);
            Require(preview.canRestore, "Actual process termination left an unrecoverable transaction: " + preview.message); vault.RestoreRecovery(id, preview.token);
            string directory = Path.Combine(fixture, "vault"); Require(File.ReadAllText(Path.Combine(directory, "First.md")) == "# First\r\n" && File.ReadAllText(Path.Combine(directory, "Ref.md")) == "[[First]]\r\n", "Crash recovery lost original text");
            Require(!File.Exists(Path.Combine(directory, "Next.md")) && File.Exists(Path.Combine(directory, "First.md.inklet.json")), "Crash recovery lost names or annotations");
            Console.WriteLine("INKLOOM_CRASH_PASS " + stage);
        }
    }

    static void VerifyCrossVolumeIdentity(string root, string projectRoot) {
        if (String.Equals(Path.GetPathRoot(root), Path.GetPathRoot(projectRoot), StringComparison.OrdinalIgnoreCase)) { Console.WriteLine("INKLOOM_CROSS_VOLUME_SKIP no-second-volume"); return; }
        string source = Path.Combine(root, "cross-volume-source"); string destination = Path.Combine(projectRoot, "verification", "cross-volume-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(source); Directory.CreateDirectory(destination);
        try {
            string original = Path.Combine(source, "Note.md"); string copied = Path.Combine(destination, "Note.md"); File.WriteAllText(original, "# Cross volume\r\n", new UTF8Encoding(true)); File.Copy(original, copied);
            var sourceStore = new FileStore(Path.Combine(root, "cross-volume-profile-a")); var first = new VaultStore(sourceStore); first.SetVaultDirectory(source); string id = first.NoteId(original);
            string manifest = sourceStore.Json.Serialize(first.ExportIdentity()); var second = new VaultStore(new FileStore(Path.Combine(root, "cross-volume-profile-b"))); second.SetVaultDirectory(destination);
            Require(second.NoteId(copied) != id, "Cross-volume fixture unexpectedly reused identity before explicit import");
            var preview = second.PreviewIdentity(manifest); Require(preview.canImport, preview.message); second.ImportIdentity(manifest, preview.token);
            Require(second.NoteId(copied) == id && File.ReadAllBytes(original).SequenceEqual(File.ReadAllBytes(copied)), "Cross-volume identity import changed content or identity");
            Console.WriteLine("INKLOOM_CROSS_VOLUME_PASS " + Path.GetPathRoot(source) + " to " + Path.GetPathRoot(destination));
        } finally { Directory.Delete(destination, true); }
    }

    static void VerifyWatcherOverflow(string root) {
        string directory = Path.Combine(root, "watcher-overflow"); Directory.CreateDirectory(directory);
        var store = new FileStore(Path.Combine(root, "watcher-profile")); var vault = new VaultStore(store); vault.SetVaultDirectory(directory);
        string note = Path.Combine(directory, "Probe.md"); File.WriteAllText(note, "# Before\n"); vault.DescribeVault();
        using (var entered = new System.Threading.ManualResetEventSlim()) using (var release = new System.Threading.ManualResetEventSlim()) using (var overflow = new System.Threading.ManualResetEventSlim()) using (var watcher = new FileSystemWatcher(directory)) {
            int blocked = 0; watcher.InternalBufferSize = 4096; watcher.NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite;
            watcher.Created += (sender, change) => { if (System.Threading.Interlocked.Exchange(ref blocked, 1) == 0) { entered.Set(); release.Wait(20000); } };
            watcher.Error += (sender, error) => { vault.Invalidate(null); overflow.Set(); }; watcher.EnableRaisingEvents = true;
            try {
                File.WriteAllText(Path.Combine(directory, "start.tmp"), ""); Require(entered.Wait(5000), "Watcher did not receive initial notification");
                for (int index = 0; index < 3000; index++) File.WriteAllText(Path.Combine(directory, "burst-" + index + ".tmp"), "");
                File.WriteAllText(note, "# After!\n"); release.Set(); Require(overflow.Wait(10000), "Real watcher overflow did not occur");
                Require(store.Json.Serialize(vault.DescribeVault(true)).Contains("After!"), "Full rescan after overflow missed updated note");
            } finally { release.Set(); watcher.EnableRaisingEvents = false; }
        }
        Console.WriteLine("INKLOOM_WATCHER_PASS real-buffer-overflow-rescan");
    }
}
import React, { useCallback, useState } from "react";
import {
   Alert,
   Box,
   Button,
   ButtonBase,
   CircularProgress,
   Divider,
   IconButton,
   Stack,
   TextField,
   Tooltip,
   Typography,
   useMediaQuery,
} from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomModal from "@src/components/Modal";
import CustomSwitch from "@src/components/CustomSwitch";
import Icon from "@src/components/Icon";
import SettingsField from "./SettingsField";
import { AUTOMATION_REGISTRY } from "@src/lib/automations/registry";
import {
   AUTO_GENERATED_WHEN_OMITTED,
   getDefaultTemplate,
} from "@src/lib/automations/templates";
import type {
   AutomationGroupEntry,
   ChatAutomationsGroups,
} from "@src/lib/chatAutomations";

/**
 * Settings → Chat → Automation (Phase B, UI redesign).
 *
 * The tab shows ONE compact entry — a "Manage Automations"
 * button. All seven automations are configured inside a
 * single modal with a master–detail layout: a compact list
 * of automations (name + enable switch, all visible at
 * once) on the left, and the selected automation's Fields
 * (Required/Optional) and Code Template editor on the
 * right. The layout is sized to fit normal laptop
 * viewports without scrolling. Configuration only —
 * nothing here executes an automation.
 *
 * Reads/writes go through the dedicated, version-checked
 * API (/api/settings/chat-automations); the modal's Save
 * never touches the generic settings form save. Legacy
 * stored configuration (defaults/postSummary/
 * summaryTemplate) is carried through untouched — this UI
 * neither edits nor discards it. Rendered only for users
 * with the settings permission (ChatTab gates it); the API
 * enforces the same server-side.
 */

interface AvailableGroup {
   id: string;
   name: string;
   memberCount: number;
}

interface HistoryMeta {
   version: number;
   actorId: string;
   timestamp: string;
}

interface ApiPayload {
   version: number;
   groups: ChatAutomationsGroups;
   history: HistoryMeta[];
   availableGroups?: AvailableGroup[];
   error?: string;
   config?: { version: number; groups: ChatAutomationsGroups; history: HistoryMeta[] };
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export default function ChatAutomationsSection() {
   const [open, setOpen] = useState(false);
   const [loading, setLoading] = useState(false);
   const [loadError, setLoadError] = useState<string | null>(null);
   const [loaded, setLoaded] = useState(false);
   const [version, setVersion] = useState(0);
   const [serverGroups, setServerGroups] = useState<ChatAutomationsGroups>({});
   const [draft, setDraft] = useState<ChatAutomationsGroups>({});
   const [history, setHistory] = useState<HistoryMeta[]>([]);
   const [availableGroups, setAvailableGroups] = useState<AvailableGroup[]>([]);
   const [selectedGroupId, setSelectedGroupId] = useState<string>("");
   const [selectedAutomationId, setSelectedAutomationId] = useState<string>(
      AUTOMATION_REGISTRY[0].id,
   );
   const [saving, setSaving] = useState(false);
   const [restoring, setRestoring] = useState(false);
   const [notice, setNotice] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(null);
   const [copiedId, setCopiedId] = useState<string | null>(null);
   // Shorter viewports get a denser editor so the modal
   // still fits without scrolling.
   const shortViewport = useMediaQuery("(max-height: 720px)");

   const adopt = useCallback((payload: { version: number; groups: ChatAutomationsGroups; history: HistoryMeta[] }) => {
      setVersion(payload.version);
      setServerGroups(payload.groups);
      setDraft(clone(payload.groups));
      setHistory(payload.history || []);
   }, []);

   const load = useCallback(async () => {
      setLoading(true);
      setLoadError(null);
      try {
         const res = await fetch("/api/settings/chat-automations");
         const data = (await res.json()) as ApiPayload;
         if (!res.ok) throw new Error(data.error || "Failed to load automation configuration.");
         adopt(data);
         setAvailableGroups(data.availableGroups || []);
         setSelectedGroupId((prev) => {
            const ids = (data.availableGroups || []).map((g) => g.id);
            return prev && ids.includes(prev) ? prev : ids[0] || "";
         });
         setLoaded(true);
      } catch (e) {
         setLoadError(e instanceof Error ? e.message : "Failed to load automation configuration.");
      } finally {
         setLoading(false);
      }
   }, [adopt]);

   const openModal = () => {
      setOpen(true);
      setNotice(null);
      if (!loaded) void load();
   };

   /** Closing discards every unsaved draft change —
    *  materialized defaults and edits live only in the
    *  draft until Save Changes is clicked. */
   const closeModal = () => {
      setDraft(clone(serverGroups));
      setNotice(null);
      setOpen(false);
   };

   const dirty = JSON.stringify(draft) !== JSON.stringify(serverGroups);
   const selectedAutomations: Record<string, AutomationGroupEntry> =
      (selectedGroupId && draft[selectedGroupId]?.automations) || {};
   const selectedDef =
      AUTOMATION_REGISTRY.find((d) => d.id === selectedAutomationId) || AUTOMATION_REGISTRY[0];
   const selectedEntry: AutomationGroupEntry =
      selectedAutomations[selectedDef.id] || { enabled: false };
   const selectedTemplate =
      selectedEntry.codeTemplate ?? getDefaultTemplate(selectedDef.id) ?? "";

   /** Ensure a draft entry exists for (group, automation),
    *  materializing its default code template when the entry
    *  has none yet — what the editor shows is what Save
    *  stores. Legacy stored properties ride along untouched. */
   const ensureEntry = (
      groups: ChatAutomationsGroups,
      groupId: string,
      automationId: string,
   ): AutomationGroupEntry => {
      const group = groups[groupId] || { automations: {} };
      const entry = group.automations[automationId] || { enabled: false };
      if (entry.codeTemplate === undefined) {
         const def = getDefaultTemplate(automationId);
         if (def !== undefined) entry.codeTemplate = def;
      }
      group.automations[automationId] = entry;
      groups[groupId] = group;
      return entry;
   };

   const patchEntry = (automationId: string, patch: Partial<AutomationGroupEntry>) => {
      if (!selectedGroupId) return;
      setDraft((prev) => {
         const next = clone(prev);
         const entry = ensureEntry(next, selectedGroupId, automationId);
         Object.assign(entry, patch);
         return next;
      });
   };

   /** Selecting an automation materializes its default
    *  template into the draft the first time (draft-only
    *  until Save). */
   const selectAutomation = (automationId: string) => {
      setSelectedAutomationId(automationId);
      if (selectedGroupId) {
         setDraft((prev) => {
            const had = prev[selectedGroupId]?.automations?.[automationId]?.codeTemplate;
            if (had !== undefined) return prev;
            const next = clone(prev);
            ensureEntry(next, selectedGroupId, automationId);
            return next;
         });
      }
   };

   const resetTemplate = (automationId: string) => {
      const def = getDefaultTemplate(automationId);
      if (def !== undefined) patchEntry(automationId, { codeTemplate: def });
   };

   /** Required/Optional per field — stored in the existing
    *  `fields` configuration (merged, so a stored `hidden`
    *  flag or any other legacy property is preserved). */
   const patchFieldRequired = (
      automationId: string,
      fieldKey: string,
      required: boolean,
   ) => {
      if (!selectedGroupId) return;
      setDraft((prev) => {
         const next = clone(prev);
         const entry = ensureEntry(next, selectedGroupId, automationId);
         entry.fields = {
            ...(entry.fields || {}),
            [fieldKey]: { ...(entry.fields?.[fieldKey] || {}), required },
         };
         return next;
      });
   };

   const copyTemplate = async (automationId: string, text: string) => {
      try {
         await navigator.clipboard.writeText(text);
         setCopiedId(automationId);
         setTimeout(() => setCopiedId((cur) => (cur === automationId ? null : cur)), 1500);
      } catch {
         // Clipboard unavailable (permissions/insecure context) — no-op.
      }
   };

   const save = async () => {
      setSaving(true);
      setNotice(null);
      try {
         const res = await fetch("/api/settings/chat-automations", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ baseVersion: version, groups: draft }),
         });
         const data = (await res.json()) as ApiPayload;
         if (res.status === 409 && data.config) {
            adopt(data.config);
            setNotice({
               kind: "warning",
               text: "This configuration was changed by someone else, so your edits were not saved. The latest version is loaded — review it and save again.",
            });
            return;
         }
         if (!res.ok) throw new Error(data.error || "Failed to save automation configuration.");
         adopt(data);
         setNotice({ kind: "success", text: `Saved as version ${data.version}.` });
      } catch (e) {
         setNotice({ kind: "error", text: e instanceof Error ? e.message : "Failed to save automation configuration." });
      } finally {
         setSaving(false);
      }
   };

   const restore = async (restoreVersion: number) => {
      setRestoring(true);
      setNotice(null);
      try {
         const res = await fetch("/api/settings/chat-automations", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ baseVersion: version, restoreVersion }),
         });
         const data = (await res.json()) as ApiPayload;
         if (res.status === 409 && data.config) {
            adopt(data.config);
            setNotice({
               kind: "warning",
               text: "This configuration was changed by someone else. The latest version is loaded — try the restore again.",
            });
            return;
         }
         if (!res.ok) throw new Error(data.error || "Failed to restore the configuration.");
         adopt(data);
         setNotice({ kind: "success", text: `Restored version ${restoreVersion} as new version ${data.version}.` });
      } catch (e) {
         setNotice({ kind: "error", text: e instanceof Error ? e.message : "Failed to restore the configuration." });
      } finally {
         setRestoring(false);
      }
   };

   const groupOptions = availableGroups.map((g) => ({
      value: g.id,
      name: `${g.name} (${g.memberCount} member${g.memberCount === 1 ? "" : "s"})`,
   }));

   const editableFields = selectedDef.fields.filter(
      (f) => f.kind === "input" && !AUTO_GENERATED_WHEN_OMITTED.has(f.key),
   );

   return (
      <Stack spacing={2}>
         <Box>
            <Typography variant="subtitle1" fontWeight={700}>
               Automation
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.25}>
               Configure automation commands for your chat groups.
            </Typography>
         </Box>
         <Box>
            <Button variant="contained" size="small" onClick={openModal}>
               Manage Automations
            </Button>
         </Box>

         <CustomModal
            open={open}
            onClose={closeModal}
            title="Manage Automations"
            closeIcon
            size="lg"
            sx={{ display: "flex", flexDirection: "column", maxHeight: "94vh" }}
         >
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
               Configure the command templates available in this chat group.
            </Typography>

            {loading ? (
               <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 2 }}>
                  <CircularProgress size={18} />
                  <Typography variant="body2" color="text.secondary">
                     Loading automation configuration…
                  </Typography>
               </Stack>
            ) : loadError ? (
               <Box>
                  <Typography variant="body2" color="error">{loadError}</Typography>
                  <Button size="small" sx={{ mt: 0.5 }} onClick={() => void load()}>
                     Retry
                  </Button>
               </Box>
            ) : availableGroups.length === 0 ? (
               <Typography variant="body2" color="text.secondary">
                  No group conversations exist yet. Create a group from the Chat page first —
                  automations are configured per group.
               </Typography>
            ) : (
               <>
                  <Box sx={{ maxWidth: 420 }}>
                     <SettingsField
                        label="Chat Group"
                        helper="Configuration applies to this group only. Group membership or group admin status never grants configuration access — only the settings permission does."
                     >
                        <CustomAutocomplete
                           arrow
                           size="small"
                           options={groupOptions}
                           getOptionLabel={(o: any) => o?.name || ""}
                           isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
                           value={groupOptions.find((o) => o.value === selectedGroupId) || null}
                           onChange={(next: any) => {
                              if (next) setSelectedGroupId(next.value);
                           }}
                        />
                     </SettingsField>
                  </Box>

                  <Stack
                     direction={{ xs: "column", sm: "row" }}
                     spacing={2}
                     sx={{
                        mt: 2,
                        minHeight: 0,
                        overflowY: { xs: "auto", sm: "visible" },
                     }}
                  >
                     {/* Left pane — all seven automations, every
                         enable state visible at once. */}
                     <Box
                        sx={{
                           width: { xs: "100%", sm: 218 },
                           flexShrink: 0,
                           borderRight: { sm: 1 },
                           borderColor: "divider",
                           pr: { sm: 2 },
                        }}
                     >
                        {AUTOMATION_REGISTRY.map((def) => {
                           const entry: AutomationGroupEntry =
                              selectedAutomations[def.id] || { enabled: false };
                           const isSelected = def.id === selectedDef.id;
                           return (
                              <ButtonBase
                                 key={def.id}
                                 onClick={() => selectAutomation(def.id)}
                                 sx={{
                                    display: "flex",
                                    width: "100%",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    textAlign: "left",
                                    px: 1,
                                    py: 0.625,
                                    borderRadius: 1,
                                    bgcolor: isSelected ? "action.selected" : "transparent",
                                    "&:hover": {
                                       bgcolor: isSelected ? "action.selected" : "action.hover",
                                    },
                                 }}
                              >
                                 <Typography
                                    variant="body2"
                                    fontWeight={isSelected ? 600 : 400}
                                    noWrap
                                    sx={{ pr: 1 }}
                                 >
                                    {def.name}
                                 </Typography>
                                 <span
                                    onClick={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => e.stopPropagation()}
                                 >
                                    <CustomSwitch
                                       checked={entry.enabled === true}
                                       onChange={(e) =>
                                          patchEntry(def.id, { enabled: e.target.checked })
                                       }
                                    />
                                 </span>
                              </ButtonBase>
                           );
                        })}
                     </Box>

                     {/* Right pane — the selected automation. */}
                     <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="subtitle2" fontWeight={600}>
                           {selectedDef.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                           {selectedDef.description}
                        </Typography>

                        <Typography variant="subtitle2" fontWeight={600}>
                           Fields
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                           Required or optional per field. Overrides apply when automations run in a later phase — fields the route itself requires stay required at the route.
                        </Typography>
                        <Box
                           sx={{
                              display: "grid",
                              gridTemplateColumns: { xs: "1fr", md: "1fr 1fr 1fr", sm: "1fr 1fr" },
                              columnGap: 2.5,
                              mb: 1.5,
                           }}
                        >
                           {editableFields.map((f) => {
                              const isRequired =
                                 selectedEntry.fields?.[f.key]?.required ?? f.required;
                              return (
                                 <Stack
                                    key={f.key}
                                    direction="row"
                                    alignItems="center"
                                    justifyContent="space-between"
                                    sx={{ py: 0.125 }}
                                 >
                                    <Box sx={{ minWidth: 0, pr: 1 }}>
                                       <Typography variant="body2" noWrap fontSize={13}>
                                          {f.label}
                                       </Typography>
                                       {f.required && (
                                          <Typography variant="caption" color="text.secondary" display="block" fontSize={10.5}>
                                             Required by the route
                                          </Typography>
                                       )}
                                    </Box>
                                    <Stack direction="row" alignItems="center" spacing={0.75}>
                                       <Typography
                                          variant="caption"
                                          color={isRequired ? "text.primary" : "text.secondary"}
                                          fontWeight={isRequired ? 600 : 400}
                                       >
                                          {isRequired ? "Required" : "Optional"}
                                       </Typography>
                                       <CustomSwitch
                                          checked={isRequired}
                                          onChange={(e) =>
                                             patchFieldRequired(selectedDef.id, f.key, e.target.checked)
                                          }
                                       />
                                    </Stack>
                                 </Stack>
                              );
                           })}
                        </Box>

                        <SettingsField
                           label="Code Template"
                           helper="Plain-text command template. It is stored as configuration and never executed as code."
                           width="wide"
                        >
                           <TextField
                              size="small"
                              fullWidth
                              multiline
                              minRows={shortViewport ? 3 : 4}
                              maxRows={shortViewport ? 5 : 7}
                              value={selectedTemplate}
                              onChange={(e) =>
                                 patchEntry(selectedDef.id, { codeTemplate: e.target.value })
                              }
                              inputProps={{
                                 maxLength: 10000,
                                 style: {
                                    fontFamily:
                                       "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                                    fontSize: 12.5,
                                    lineHeight: 1.5,
                                 },
                              }}
                           />
                        </SettingsField>
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
                           <Button
                              size="small"
                              variant="text"
                              onClick={() => resetTemplate(selectedDef.id)}
                           >
                              Default Template
                           </Button>
                           <Tooltip title={copiedId === selectedDef.id ? "Copied" : "Copy template"}>
                              <IconButton
                                 size="small"
                                 onClick={() => void copyTemplate(selectedDef.id, selectedTemplate)}
                                 aria-label="Copy template"
                              >
                                 <Icon icon="solar:copy-outline" width={16} />
                              </IconButton>
                           </Tooltip>
                           <Typography variant="caption" color="text.secondary">
                              {selectedTemplate.length}/10000
                           </Typography>
                        </Stack>
                     </Box>
                  </Stack>

                  {history.length > 0 && (
                     <Box sx={{ mt: 1.5 }}>
                        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                           <Typography variant="caption" fontWeight={600} color="text.secondary">
                              HISTORY
                           </Typography>
                           {[...history].reverse().map((h) => (
                              <Stack key={h.version} direction="row" spacing={0.5} alignItems="center">
                                 <Typography variant="caption">
                                    v{h.version} · {new Date(h.timestamp).toLocaleDateString()}
                                 </Typography>
                                 <Button
                                    size="small"
                                    variant="text"
                                    sx={{ minWidth: 0, px: 0.5, py: 0, fontSize: 11 }}
                                    disabled={restoring || h.version === version}
                                    onClick={() => void restore(h.version)}
                                 >
                                    Restore
                                 </Button>
                              </Stack>
                           ))}
                           <Typography variant="caption" color="text.secondary">
                              Restoring saves the snapshot as a new version.
                           </Typography>
                        </Stack>
                     </Box>
                  )}
               </>
            )}

            <Divider sx={{ mt: 1.5, mb: 1.5 }} />
            {notice && (
               <Alert severity={notice.kind} onClose={() => setNotice(null)} sx={{ mb: 1.5 }}>
                  {notice.text}
               </Alert>
            )}
            <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="flex-end">
               <Typography variant="caption" color="text.secondary" sx={{ mr: "auto" }}>
                  {loaded ? `Version ${version}${dirty ? " — unsaved changes" : ""}` : ""}
               </Typography>
               <Button variant="outlined" size="small" onClick={closeModal}>
                  Close
               </Button>
               <Button
                  variant="contained"
                  size="small"
                  disabled={!dirty || saving || loading || !!loadError}
                  onClick={() => void save()}
               >
                  {saving ? "Saving…" : "Save Changes"}
               </Button>
            </Stack>
         </CustomModal>
      </Stack>
   );
}

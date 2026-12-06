import React, { useCallback, useState } from "react";
import {
   Accordion,
   AccordionDetails,
   AccordionSummary,
   Alert,
   Box,
   Button,
   CircularProgress,
   Divider,
   IconButton,
   Stack,
   TextField,
   Tooltip,
   Typography,
} from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomModal from "@src/components/Modal";
import CustomSwitch from "@src/components/CustomSwitch";
import Icon from "@src/components/Icon";
import SettingsField from "./SettingsField";
import { AUTOMATION_REGISTRY } from "@src/lib/automations/registry";
import { getDefaultTemplate } from "@src/lib/automations/templates";
import type {
   AutomationGroupEntry,
   ChatAutomationsGroups,
} from "@src/lib/chatAutomations";

/**
 * Settings → Chat → Automation (Phase B, UI redesign).
 *
 * The tab shows ONE compact entry — a "Manage Automations"
 * button. All seven automations are configured inside a
 * single modal: pick a chat group, expand an automation,
 * edit its one Code Template, done. Configuration only —
 * nothing here executes an automation.
 *
 * Reads/writes go through the dedicated, version-checked
 * API (/api/settings/chat-automations); the modal's Save
 * never touches the generic settings form save. Legacy
 * per-field configuration stored by the earlier UI
 * (fields/defaults/postSummary/summaryTemplate) is carried
 * through untouched — this UI neither edits nor discards
 * it. Rendered only for users with the settings permission
 * (ChatTab gates it); the API enforces the same server-side.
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
   const [expandedId, setExpandedId] = useState<string | null>(null);
   const [saving, setSaving] = useState(false);
   const [restoring, setRestoring] = useState(false);
   const [notice, setNotice] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(null);
   const [copiedId, setCopiedId] = useState<string | null>(null);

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
      setExpandedId(null);
      setNotice(null);
      setOpen(false);
   };

   const dirty = JSON.stringify(draft) !== JSON.stringify(serverGroups);
   const selectedAutomations: Record<string, AutomationGroupEntry> =
      (selectedGroupId && draft[selectedGroupId]?.automations) || {};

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

   const expandAutomation = (automationId: string, expanded: boolean) => {
      setExpandedId(expanded ? automationId : null);
      if (expanded && selectedGroupId) {
         // Materialize the default template into the draft
         // the first time an automation is opened.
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
            size="md"
            sx={{ display: "flex", flexDirection: "column", maxHeight: "90vh" }}
         >
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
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
               <Box sx={{ overflowY: "auto", pr: 0.5 }}>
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

                  <Box sx={{ mt: 2 }}>
                     {AUTOMATION_REGISTRY.map((def) => {
                        const entry: AutomationGroupEntry =
                           selectedAutomations[def.id] || { enabled: false };
                        const templateText =
                           entry.codeTemplate ?? getDefaultTemplate(def.id) ?? "";
                        const expanded = expandedId === def.id;
                        return (
                           <Accordion
                              key={def.id}
                              expanded={expanded}
                              onChange={(_, isExpanded) => expandAutomation(def.id, isExpanded)}
                              disableGutters
                              elevation={0}
                              sx={{
                                 backgroundColor: "transparent",
                                 "&:before": { display: "none" },
                                 borderBottom: 1,
                                 borderColor: "divider",
                              }}
                           >
                              <AccordionSummary
                                 expandIcon={<Icon icon="solar:alt-arrow-down-outline" width={18} />}
                                 sx={{ px: 0, minHeight: 48 }}
                              >
                                 <Stack
                                    direction="row"
                                    spacing={2}
                                    alignItems="center"
                                    justifyContent="space-between"
                                    sx={{ width: "100%", pr: 1 }}
                                 >
                                    <Box sx={{ minWidth: 0 }}>
                                       <Typography variant="subtitle2" fontWeight={600}>
                                          {def.name}
                                       </Typography>
                                       <Typography variant="caption" color="text.secondary" display="block" noWrap>
                                          {def.description}
                                       </Typography>
                                    </Box>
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
                                 </Stack>
                              </AccordionSummary>
                              <AccordionDetails sx={{ px: 0, pt: 0, pb: 2 }}>
                                 <SettingsField
                                    label="Code Template"
                                    helper="Plain-text command template. It is stored as configuration and never executed as code."
                                    width="wide"
                                 >
                                    <TextField
                                       size="small"
                                       fullWidth
                                       multiline
                                       minRows={6}
                                       maxRows={14}
                                       value={templateText}
                                       onChange={(e) =>
                                          patchEntry(def.id, { codeTemplate: e.target.value })
                                       }
                                       inputProps={{
                                          maxLength: 10000,
                                          style: {
                                             fontFamily:
                                                "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                                             fontSize: 12.5,
                                             lineHeight: 1.55,
                                          },
                                       }}
                                    />
                                 </SettingsField>
                                 <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
                                    <Button
                                       size="small"
                                       variant="text"
                                       onClick={() => resetTemplate(def.id)}
                                    >
                                       Default Template
                                    </Button>
                                    <Tooltip title={copiedId === def.id ? "Copied" : "Copy template"}>
                                       <IconButton
                                          size="small"
                                          onClick={() => void copyTemplate(def.id, templateText)}
                                          aria-label="Copy template"
                                       >
                                          <Icon icon="solar:copy-outline" width={16} />
                                       </IconButton>
                                    </Tooltip>
                                    <Typography variant="caption" color="text.secondary">
                                       {templateText.length}/10000
                                    </Typography>
                                 </Stack>
                              </AccordionDetails>
                           </Accordion>
                        );
                     })}
                  </Box>

                  {history.length > 0 && (
                     <Box sx={{ mt: 2 }}>
                        <Typography variant="subtitle2" fontWeight={600} sx={{ mb: 0.5 }}>
                           Configuration History
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                           Restoring a snapshot saves it as a new version — version numbers never go back.
                        </Typography>
                        <Stack spacing={0.5}>
                           {[...history].reverse().map((h) => (
                              <Stack key={h.version} direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                                 <Typography variant="body2">
                                    Version {h.version}
                                    <Typography component="span" variant="caption" color="text.secondary">
                                       {"  ·  "}
                                       {new Date(h.timestamp).toLocaleString()}
                                    </Typography>
                                 </Typography>
                                 <Button
                                    size="small"
                                    variant="text"
                                    disabled={restoring || h.version === version}
                                    onClick={() => void restore(h.version)}
                                 >
                                    Restore
                                 </Button>
                              </Stack>
                           ))}
                        </Stack>
                     </Box>
                  )}
               </Box>
            )}

            <Divider sx={{ mt: 2, mb: 2 }} />
            {notice && (
               <Alert severity={notice.kind} onClose={() => setNotice(null)} sx={{ mb: 2 }}>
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

import React, { useCallback, useEffect, useState } from "react";
import {
   Alert,
   Box,
   Button,
   CircularProgress,
   Divider,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomSwitch from "@src/components/CustomSwitch";
import SettingsField from "./SettingsField";
import {
   AUTOMATION_REGISTRY,
   type AutomationDefinition,
   type AutomationFieldDef,
} from "@src/lib/automations/registry";
import type {
   AutomationFieldConfig,
   AutomationGroupEntry,
   ChatAutomationsGroups,
} from "@src/lib/chatAutomations";

/**
 * Settings → Chat → Automation (Phase B).
 *
 * Group-specific automation CONFIGURATION only — nothing
 * here executes an automation. Reads and writes go through
 * the dedicated, version-checked API
 * (/api/settings/chat-automations); this section never
 * touches the generic settings form save, so it cannot be
 * rolled back by a stale tab. Rendered only for users with
 * the settings permission (ChatTab gates it); the API
 * enforces the same permission server-side.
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
   const [loading, setLoading] = useState(true);
   const [loadError, setLoadError] = useState<string | null>(null);
   const [version, setVersion] = useState(0);
   const [serverGroups, setServerGroups] = useState<ChatAutomationsGroups>({});
   const [draft, setDraft] = useState<ChatAutomationsGroups>({});
   const [history, setHistory] = useState<HistoryMeta[]>([]);
   const [availableGroups, setAvailableGroups] = useState<AvailableGroup[]>([]);
   const [selectedGroupId, setSelectedGroupId] = useState<string>("");
   const [saving, setSaving] = useState(false);
   const [restoring, setRestoring] = useState(false);
   const [expandedFields, setExpandedFields] = useState<Record<string, boolean>>({});
   const [notice, setNotice] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(null);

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
      } catch (e) {
         setLoadError(e instanceof Error ? e.message : "Failed to load automation configuration.");
      } finally {
         setLoading(false);
      }
   }, [adopt]);

   useEffect(() => {
      void load();
   }, [load]);

   const dirty = JSON.stringify(draft) !== JSON.stringify(serverGroups);
   const selectedAutomations: Record<string, AutomationGroupEntry> =
      (selectedGroupId && draft[selectedGroupId]?.automations) || {};

   const patchEntry = (automationId: string, patch: Partial<AutomationGroupEntry>) => {
      if (!selectedGroupId) return;
      setDraft((prev) => {
         const next = clone(prev);
         const group = next[selectedGroupId] || { automations: {} };
         const entry = group.automations[automationId] || { enabled: false };
         group.automations[automationId] = { ...entry, ...patch };
         next[selectedGroupId] = group;
         return next;
      });
   };

   const patchFieldConfig = (
      automationId: string,
      fieldKey: string,
      flag: keyof AutomationFieldConfig,
      value: boolean,
   ) => {
      if (!selectedGroupId) return;
      setDraft((prev) => {
         const next = clone(prev);
         const group = next[selectedGroupId] || { automations: {} };
         const entry = group.automations[automationId] || { enabled: false };
         const fields = { ...(entry.fields || {}) };
         const fieldCfg = { ...(fields[fieldKey] || {}) };
         if (value) fieldCfg[flag] = true;
         else delete fieldCfg[flag];
         if (Object.keys(fieldCfg).length) fields[fieldKey] = fieldCfg;
         else delete fields[fieldKey];
         entry.fields = Object.keys(fields).length ? fields : undefined;
         group.automations[automationId] = entry;
         next[selectedGroupId] = group;
         return next;
      });
   };

   const patchDefault = (automationId: string, fieldKey: string, value: unknown) => {
      if (!selectedGroupId) return;
      setDraft((prev) => {
         const next = clone(prev);
         const group = next[selectedGroupId] || { automations: {} };
         const entry = group.automations[automationId] || { enabled: false };
         const defaults = { ...(entry.defaults || {}) };
         if (value === undefined || value === "") delete defaults[fieldKey];
         else defaults[fieldKey] = value;
         entry.defaults = Object.keys(defaults).length ? defaults : undefined;
         group.automations[automationId] = entry;
         next[selectedGroupId] = group;
         return next;
      });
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

   const renderDefaultEditor = (def: AutomationDefinition, field: AutomationFieldDef, entry: AutomationGroupEntry) => {
      const value = entry.defaults?.[field.key];
      if (field.type === "boolean") {
         return (
            <Stack key={field.key} direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ py: 0.75 }}>
               <Box sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle2" fontWeight={600}>{field.label}</Typography>
                  {field.note && (
                     <Typography variant="caption" color="text.secondary" display="block">{field.note}</Typography>
                  )}
               </Box>
               <CustomSwitch
                  checked={value === true}
                  onChange={(e) => patchDefault(def.id, field.key, e.target.checked ? true : undefined)}
               />
            </Stack>
         );
      }
      if (field.type === "select" && field.options) {
         const options = field.options.map((o) => ({ value: o, name: o }));
         return (
            <SettingsField key={field.key} label={field.label} helper={field.note}>
               <CustomAutocomplete
                  arrow
                  size="small"
                  options={options}
                  getOptionLabel={(o: any) => o?.name || ""}
                  isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
                  value={options.find((o) => o.value === value) || null}
                  onChange={(next: any) => patchDefault(def.id, field.key, next ? next.value : undefined)}
               />
            </SettingsField>
         );
      }
      const isNumber = field.type === "number" || field.type === "money";
      return (
         <SettingsField key={field.key} label={field.label} helper={field.note}>
            <TextField
               size="small"
               fullWidth
               type={isNumber ? "number" : "text"}
               placeholder={field.label}
               value={value === undefined || value === null ? "" : String(value)}
               onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "") patchDefault(def.id, field.key, undefined);
                  else if (isNumber) {
                     const parsed = Number(raw);
                     if (Number.isFinite(parsed)) patchDefault(def.id, field.key, parsed);
                  } else patchDefault(def.id, field.key, raw);
               }}
            />
         </SettingsField>
      );
   };

   const renderFieldOptions = (def: AutomationDefinition, entry: AutomationGroupEntry) => {
      const inputFields = def.fields.filter((f) => f.kind === "input");
      if (!inputFields.length) return null;
      const expanded = expandedFields[def.id] === true;
      return (
         <Box key={`${def.id}-fields`}>
            <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ py: 0.75 }}>
               <Box sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle2" fontWeight={600}>Field Options</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                     Required / hidden overrides for the fields of this automation.
                  </Typography>
               </Box>
               <Button
                  size="small"
                  variant="text"
                  onClick={() =>
                     setExpandedFields((prev) => ({ ...prev, [def.id]: !expanded }))
                  }
               >
                  {expanded ? "Hide" : "Show"}
               </Button>
            </Stack>
            {expanded && (
               <Stack spacing={0.5}>
                  <Typography variant="caption" color="text.secondary" display="block">
                     Overrides apply when this automation runs in a later phase. A field the
                     route itself requires stays required regardless of the override.
                  </Typography>
                  {inputFields.map((field) => {
                     const cfg = entry.fields?.[field.key] || {};
                     return (
                        <Stack
                           key={field.key}
                           direction="row"
                           spacing={2}
                           alignItems="center"
                           justifyContent="space-between"
                           sx={{ py: 0.5 }}
                        >
                           <Box sx={{ minWidth: 0 }}>
                              <Typography variant="body2" fontWeight={500}>
                                 {field.label}
                              </Typography>
                              {field.required && (
                                 <Typography variant="caption" color="text.secondary" display="block">
                                    Required by the route
                                 </Typography>
                              )}
                           </Box>
                           <Stack direction="row" spacing={2} alignItems="center">
                              <Stack direction="row" spacing={0.75} alignItems="center">
                                 <Typography variant="caption" color="text.secondary">
                                    Required
                                 </Typography>
                                 <CustomSwitch
                                    checked={cfg.required === true}
                                    onChange={(e) =>
                                       patchFieldConfig(def.id, field.key, "required", e.target.checked)
                                    }
                                 />
                              </Stack>
                              <Stack direction="row" spacing={0.75} alignItems="center">
                                 <Typography variant="caption" color="text.secondary">
                                    Hidden
                                 </Typography>
                                 <CustomSwitch
                                    checked={cfg.hidden === true}
                                    onChange={(e) =>
                                       patchFieldConfig(def.id, field.key, "hidden", e.target.checked)
                                    }
                                 />
                              </Stack>
                           </Stack>
                        </Stack>
                     );
                  })}
               </Stack>
            )}
         </Box>
      );
   };

   return (
      <Stack spacing={2}>
         <Box>
            <Typography variant="subtitle1" fontWeight={700}>
               Automation
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.25}>
               Choose which POS automations each chat group can use, with defaults and an
               optional summary message. This is configuration only — automations run from
               the Chat page in a later phase.
            </Typography>
         </Box>

         {loading ? (
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ py: 1 }}>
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
               <SettingsField
                  label="Chat Group"
                  helper="Configuration applies to this group only. Group membership or group admin status never grants configuration access — only the settings permission does."
               >
                  <CustomAutocomplete
                     arrow
                     size="small"
                     options={availableGroups.map((g) => ({
                        value: g.id,
                        name: `${g.name} (${g.memberCount} member${g.memberCount === 1 ? "" : "s"})`,
                     }))}
                     getOptionLabel={(o: any) => o?.name || ""}
                     isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
                     value={
                        availableGroups
                           .map((g) => ({ value: g.id, name: `${g.name} (${g.memberCount} member${g.memberCount === 1 ? "" : "s"})` }))
                           .find((o) => o.value === selectedGroupId) || null
                     }
                     onChange={(next: any) => {
                        if (next) setSelectedGroupId(next.value);
                     }}
                  />
               </SettingsField>

               {AUTOMATION_REGISTRY.map((def, i) => {
                  const entry: AutomationGroupEntry = selectedAutomations[def.id] || { enabled: false };
                  const defaultFields = def.fields.filter((f) => f.supportsDefault);
                  return (
                     <React.Fragment key={def.id}>
                        {i > 0 && <Divider />}
                        <Box sx={{ py: 0.5 }}>
                           <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                              <Box sx={{ minWidth: 0 }}>
                                 <Typography variant="subtitle2" fontWeight={600}>{def.name}</Typography>
                                 <Typography variant="body2" color="text.secondary">{def.description}</Typography>
                              </Box>
                              <CustomSwitch
                                 checked={entry.enabled === true}
                                 onChange={(e) => patchEntry(def.id, { enabled: e.target.checked })}
                              />
                           </Stack>
                           {entry.enabled && (
                              <Stack spacing={1.5} sx={{ mt: 1.5 }}>
                                 {defaultFields.map((f) => renderDefaultEditor(def, f, entry))}
                                 {renderFieldOptions(def, entry)}
                                 {def.supportsSummary && (
                                    <>
                                       <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ py: 0.75 }}>
                                          <Box sx={{ minWidth: 0 }}>
                                             <Typography variant="subtitle2" fontWeight={600}>Post Summary Message</Typography>
                                             <Typography variant="caption" color="text.secondary" display="block">
                                                Post the summary template to the group after a successful run (later phase).
                                             </Typography>
                                          </Box>
                                          <CustomSwitch
                                             checked={entry.postSummary === true}
                                             onChange={(e) => patchEntry(def.id, { postSummary: e.target.checked })}
                                          />
                                       </Stack>
                                       {entry.postSummary && (
                                          <SettingsField
                                             label="Summary Template"
                                             helper={`Plain text only, up to 1,000 characters. ${entry.summaryTemplate?.length || 0}/1000`}
                                          >
                                             <TextField
                                                size="small"
                                                fullWidth
                                                multiline
                                                minRows={2}
                                                maxRows={4}
                                                placeholder="e.g. Order created successfully."
                                                value={entry.summaryTemplate || ""}
                                                onChange={(e) => patchEntry(def.id, { summaryTemplate: e.target.value })}
                                                inputProps={{ maxLength: 1000 }}
                                             />
                                          </SettingsField>
                                       )}
                                    </>
                                 )}
                              </Stack>
                           )}
                        </Box>
                     </React.Fragment>
                  );
               })}

               {notice && (
                  <Alert severity={notice.kind} onClose={() => setNotice(null)}>
                     {notice.text}
                  </Alert>
               )}

               <Stack direction="row" spacing={2} alignItems="center">
                  <Button variant="contained" size="small" disabled={!dirty || saving} onClick={() => void save()}>
                     {saving ? "Saving…" : "Save Automation Settings"}
                  </Button>
                  <Typography variant="caption" color="text.secondary">
                     Version {version}
                     {dirty ? " — unsaved changes" : ""}
                  </Typography>
               </Stack>

               {history.length > 0 && (
                  <Box>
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
            </>
         )}
      </Stack>
   );
}

import { describe, expect, it } from "vitest";
import { afterPendingOptimizationAutosave, appendSuggestedTag, approvedMetadataUpdate, changedOptimizationFields, conflictingOptimizationFields, draftFromOptimization, hasUnstoredOptimizationChanges, hasOptimizationDraftWork, needsMetadataReview, optimizationAdvice, optimizationResult, prioritizeOptimizationVideos, optimizationRequest, reconcileOptimizationDraft, shouldAutosaveOptimizationDraft } from "../../src/shared/optimization";

const record = optimizationResult.parse({
  videoId: "abcdefghijk", channelId: "UC1234567890123456789012",
  title: "RV Solar Battery Upgrade", description: "", tags: ["RV solar", "rv solar"],
  fetchedAt: "2026-11-14T00:00:00Z",
});
describe("owner video metadata quality advice", () => {
  it("validates an exact YouTube video selection", () => {
    expect(optimizationRequest.safeParse({ videoId: "abcdefghijk" }).success).toBe(true);
    expect(optimizationRequest.safeParse({ videoId: "https://youtube.com/watch?v=abcdefghijk" }).success).toBe(false);
  });
  it("flags empty descriptions and duplicate tags without inventing performance scores", () => {
    const result = optimizationAdvice(record);
    expect(result.tips.some(t => t.field === "description")).toBe(true);
    expect(result.tips.some(t => t.label === "Remove duplicate tags")).toBe(true);
    expect(Object.hasOwn(result, "keywordVolume")).toBe(false);
  });
  it("only derives candidate phrases from words in the owner's current title", () => {
    const result = optimizationAdvice({ ...record, tags: [] });
    expect(result.candidateTags).toContain("Solar Battery");
    expect(result.candidateTags).not.toContain("viral trending");
  });
  it("adds only selected tag phrases to an editable draft without duplicates", () => {
    expect(appendSuggestedTag("RV solar", "Solar Battery")).toBe("RV solar, Solar Battery");
    expect(appendSuggestedTag("RV solar, Solar Battery", "solar battery"))
      .toBe("RV solar, Solar Battery");
    expect(appendSuggestedTag("", "Solar Battery")).toBe("Solar Battery");
    expect(appendSuggestedTag("RV solar, ", "Solar Battery")).toBe("RV solar, Solar Battery");
    expect(appendSuggestedTag("RV solar", "<bad>")).toBe("RV solar");
    expect(appendSuggestedTag("RV solar", "foo,bar")).toBe("RV solar");
  });
  it("offers a title-grounded description starter without changing the original", () => {
    const result = optimizationAdvice(record);
    expect(result.suggestedDescriptionOpening).toContain(record.title);
    expect(result.suggestedDescriptionOpening).toContain("truthful summary");
    expect(result.suggestedDescriptionOpening).toContain("\n\n");
    expect(result.suggestedDescriptionOpening).not.toContain("\\n");
    expect(record.description).toBe("");
    expect(optimizationAdvice({ ...record, description: "A real summary." }).suggestedDescriptionOpening)
      .toBeNull();
  });
  it("prevents publishing an unfilled starter template, even after approval", () => {
    const suggested = optimizationAdvice(record).suggestedDescriptionOpening;
    expect(suggested).not.toBeNull();
    const input = { original: record, approved: true as const,
      approvedFields: ["description"],
      proposed: { title: record.title, description: suggested!, tags: record.tags } };
    expect(approvedMetadataUpdate.safeParse(input).success).toBe(false);
    expect(approvedMetadataUpdate.safeParse({
      ...input, proposed: { ...input.proposed,
        description: "Our hands-on RV solar battery installation and what we learned." },
    }).success).toBe(true);
  });
  it("warns about front-loaded links while explicitly preserving disclosures", () => {
    const result = optimizationAdvice({
      ...record, description: "https://example.org/gear\\nAffiliate links disclosed here.",
    });
    const message = result.tips.find(t => t.label === "Consider leading with the video's story");
    expect(message?.reason).toContain("disclosures");
  });
  it("detects missing first chapter and unrelated long descriptions without inventing timestamps", () => {
    const result = optimizationAdvice({
      ...record,
      description: "This is a travel diary about a long walk in a city, restaurant options, practical travel advice, and lots of other detail unrelated to the stated video topic.\n1:20 Arrival\n2:40 Highlights",
    });
    expect(result.tips.some(t => t.label === "Check chapter timestamps")).toBe(true);
    expect(result.tips.some(t => t.label === "Connect the opening to your video title")).toBe(true);
    expect(result.tips.find(t => t.label === "Check chapter timestamps")?.reason).toContain("Do not invent");
  });
  it("does not flag valid chapters beginning at 0:00", () => {
    const result = optimizationAdvice({
      ...record,
      description: "0:00 Introduction\n1:20 Arrival\n2:40 Highlights",
    });
    expect(result.tips.some(t => t.label === "Check chapter timestamps")).toBe(false);
  });
  it("flags duplicate and backwards chapter timestamps without rewriting them", () => {
    const description = "0:00 Intro\n2:40 Tour\n2:40 Details\n1:20 Recap";
    const result = optimizationAdvice({ ...record, description });
    expect(result.tips.some(t => t.label === "Review chapter order")).toBe(true);
    expect(result.tips.find(t => t.label === "Review chapter order")?.reason)
      .toContain("no timestamps will be changed automatically");
    expect(description).toContain("2:40 Details");
    expect(needsMetadataReview({ ...record, description })).toBe(true);
  });
  it("flags malformed chapter seconds or hour-format minutes without changing text", () => {
    const invalid = "0:00 Intro\n1:75 Arrival\n1:60:00 Wrap-up";
    const result = optimizationAdvice({ ...record, description: invalid });
    const warning = result.tips.find(t => t.label === "Review invalid chapter timestamps");
    expect(warning?.reason).toContain("no timestamps will be corrected automatically");
    expect(needsMetadataReview({ ...record, description: invalid })).toBe(true);
    expect(invalid).toContain("1:75 Arrival");
  });
  it("does not flag valid chapter boundary values or long-running videos", () => {
    const result = optimizationAdvice({
      ...record, description: "0:00 Intro\n59:59 Tour\n1:59:59 Outro\n2:00:00 Credits",
    });
    expect(result.tips.some(t => t.label === "Review invalid chapter timestamps")).toBe(false);
    expect(result.tips.some(t => t.label === "Review chapter order")).toBe(false);
  });
  it("accepts ascending hour-format chapter timestamps", () => {
    const result = optimizationAdvice({
      ...record, description: "0:00 Intro\n9:59 Tour\n1:00:00 Wrap-up",
    });
    expect(result.tips.some(t => t.label === "Review chapter order")).toBe(false);
  });
  it("keeps unfinished description edits while refreshing other metadata", () => {
    const draft = { ...draftFromOptimization(record), description: "Work in progress" };
    const refreshed = { ...record, title: "Updated RV Solar Battery Upgrade",
      fetchedAt: "2026-11-20T00:00:00Z" };
    expect(reconcileOptimizationDraft(record, refreshed, draft)).toEqual({
      draft: { ...draft, title: refreshed.title }, preserved: true, conflict: false,
    });
    expect(record.description).toBe("");
  });
  it("warns if the same metadata field changed locally and remotely", () => {
    const draft = { ...draftFromOptimization(record), title: "My better title" };
    const remote = { ...record, title: "Different current YouTube title" };
    expect(reconcileOptimizationDraft(record, remote, draft)).toEqual({
      draft, preserved: true, conflict: true,
    });
  });
  it("identifies only fields edited both locally and remotely to different values", () => {
    const draft = { ...draftFromOptimization(record),
      title: "My revised title", description: "My description" };
    const remote = { ...record, title: "A different remote title", tags: ["new tag"] };
    expect(conflictingOptimizationFields(record, remote, draft)).toEqual(["title"]);
    expect(conflictingOptimizationFields(record, remote, {
      ...draft, title: remote.title,
    })).toEqual([]);
    expect(conflictingOptimizationFields(record, record, draft)).toEqual([]);
  });
  it("reports simultaneous conflicts in title, description and tags", () => {
    const draft = { title: "Local title", description: "Local summary", tags: "local tag" };
    const remote = { ...record, title: "Remote title",
      description: "Remote summary", tags: ["remote tag"] };
    expect(conflictingOptimizationFields(record, remote, draft))
      .toEqual(["title", "description", "tags"]);
    expect(reconcileOptimizationDraft(record, remote, draft)).toEqual({
      draft, preserved: true, conflict: true,
    });
  });
  it("updates untouched drafts to fresh values and handles matching remote edits", () => {
    const remote = { ...record, description: "Remote updated description" };
    expect(reconcileOptimizationDraft(record, remote, draftFromOptimization(record))).toEqual({
      draft: draftFromOptimization(remote), preserved: false, conflict: false,
    });
    expect(reconcileOptimizationDraft(record, remote, {
      ...draftFromOptimization(record), description: "Remote updated description",
    }).conflict).toBe(false);
  });
  it("identifies changed metadata fields without marking unchanged tags or trims as edits", () => {
    const original = draftFromOptimization(record);
    expect(changedOptimizationFields(record, original)).toEqual([]);
    expect(changedOptimizationFields(record, { ...original, title: `  ${record.title}  ` })).toEqual([]);
    expect(changedOptimizationFields(record, { ...original, tags: "RV solar, rv solar, " })).toEqual([]);
    expect(changedOptimizationFields(record, {
      ...original, description: "An accurate summary", tags: "RV solar",
    })).toEqual(["description", "tags"]);
  });
  it("tracks edits after an explicit local save without publishing", () => {
    const saved = draftFromOptimization(record);
    expect(hasUnstoredOptimizationChanges(saved, saved)).toBe(false);
    expect(hasUnstoredOptimizationChanges({ ...saved, title: "Edited title" }, saved)).toBe(true);
    expect(hasUnstoredOptimizationChanges({ ...saved, tags: saved.tags + " " }, saved)).toBe(true);
    expect(hasUnstoredOptimizationChanges({ ...saved }, { ...saved })).toBe(false);
  });
  it("drains an in-flight autosave before removing a saved draft", async () => {
    const order: string[] = [];
    let completeSave: (() => void) | undefined;
    const pending = new Promise<void>(resolve => { completeSave = resolve; });
    const removal = afterPendingOptimizationAutosave(pending, async () => {
      order.push("remove");
      return "removed";
    });
    await Promise.resolve();
    expect(order).toEqual([]);
    order.push("saved");
    completeSave!();
    await expect(removal).resolves.toBe("removed");
    expect(order).toEqual(["saved", "remove"]);
    await expect(afterPendingOptimizationAutosave(undefined, async () => "removed"))
      .resolves.toBe("removed");
  });
  it("writes the newer manual draft after a pending older autosave", async () => {
    let finishOlderSave: (() => void) | undefined;
    const saved: string[] = [];
    const olderSave = new Promise<void>(resolve => { finishOlderSave = resolve; });
    const manualSave = afterPendingOptimizationAutosave(olderSave, async () => {
      saved.push("newer manual draft");
      return true;
    });
    // The manual write must not execute while an older write is pending.
    await Promise.resolve();
    expect(saved).toEqual([]);
    saved.push("older autosave");
    finishOlderSave!();
    await expect(manualSave).resolves.toBe(true);
    expect(saved).toEqual(["older autosave", "newer manual draft"]);
  });
  it("autosaves only after explicit opt-in and never with unresolved conflicts", () => {
    const original = draftFromOptimization(record);
    const edited = { ...original, description: "A draft summary" };
    expect(shouldAutosaveOptimizationDraft(false, edited, original, [])).toBe(false);
    expect(shouldAutosaveOptimizationDraft(true, edited, original, [])).toBe(true);
    expect(shouldAutosaveOptimizationDraft(true, edited, original, ["description"])).toBe(false);
    expect(shouldAutosaveOptimizationDraft(true, original, original, [])).toBe(false);
    expect(shouldAutosaveOptimizationDraft(true, edited, edited, [])).toBe(false);
  });
  it("finds saved, unsaved and conflicted draft work independently of metadata advice", () => {
    const baseline = draftFromOptimization(record);
    expect(hasOptimizationDraftWork(record, baseline, false, [])).toBe(false);
    expect(hasOptimizationDraftWork(record, undefined, false, [])).toBe(false);
    expect(hasOptimizationDraftWork(record, baseline, true, [])).toBe(true);
    expect(hasOptimizationDraftWork(record, baseline, false, ["description"])).toBe(true);
    expect(hasOptimizationDraftWork(record,
      { ...baseline, description: "Unfinished summary" }, false, [])).toBe(true);
    expect(hasOptimizationDraftWork(record,
      { ...baseline, tags: baseline.tags + " " }, false, [])).toBe(true);
  });
  it("prioritizes conflicts and local work without inventing video scores", () => {
    const other = (id: string, description = "") => ({
      ...record, videoId: id, description, tags: ["unique", "keywords"],
      title: "Practical RV Maintenance and Long-Term Ownership Guide",
    });
    const complete = "Practical RV Maintenance and Long-Term Ownership Guide: Detailed notes on actual repair steps, tools used, precautions, and real verified results.";
    const ready = other("qqqqqqqqqqq", complete);
    const gap = other("rrrrrrrrrrr");
    const saved = other("sssssssssss", complete);
    const edited = other("ttttttttttt", complete);
    const conflict = other("uuuuuuuuuuu", complete);
    const secondConflict = other("vvvvvvvvvvv", complete);
    const list = [ready, gap, saved, edited, conflict, secondConflict];
    const ordered = prioritizeOptimizationVideos(list, {
      [edited.videoId]: { ...draftFromOptimization(edited), title: "A draft revision" },
    }, { [saved.videoId]: true }, {
      [conflict.videoId]: ["description"],
      [secondConflict.videoId]: ["tags"],
    });
    expect(ordered.map(video => video.videoId)).toEqual([
      conflict.videoId, secondConflict.videoId, edited.videoId,
      saved.videoId, gap.videoId, ready.videoId,
    ]);
    expect(list[0]).toBe(ready); // sorting must not mutate the caller
    expect(prioritizeOptimizationVideos([ready, saved], {}, {}, {})
      .map(video => video.videoId)).toEqual([ready.videoId, saved.videoId]);
  });
  it("filters only videos with rule-based metadata gaps without guessing performance", () => {
    expect(needsMetadataReview(record)).toBe(true);
    const complete = {
      ...record,
      title: "Our Guide to Practical RV Solar Power Systems",
      description: "Our Guide to Practical RV Solar Power Systems explains the actual panel layout and our documented equipment installation steps, with measured safety notes.",
      tags: ["RV Solar", "battery", "installation"],
    };
    expect(needsMetadataReview(complete)).toBe(false);
    expect(optimizationAdvice(complete).tips.every(tip =>
      tip.label === "Review topic phrases from your title" ||
      tip.label === "No basic metadata gaps detected")).toBe(true);
    expect(needsMetadataReview({ ...complete, description: "" })).toBe(true);
  });
  it("does not treat adequate basic metadata as proof of optimal reach", () => {
    const result = optimizationAdvice({ ...record, title: "A practical comparison of RV solar battery upgrades",
      description: "This is an accurate summary of the actual video, showing our RV solar system and the installed equipment with what we learned.",
      tags: ["practical comparison", "battery upgrades", "solar battery"] });
    expect(result.tips.every(t => !/guarantee|proven viral/i.test(t.reason))).toBe(true);
  });
});

// Buttons call the permission-checked muster_enterprise.api.delegation_* methods, then refresh the list.
frappe.query_reports["Needs attention"] = {
	filters: [
		{ fieldname: "owner", label: __("Owner"), fieldtype: "Link", options: "User" },
		{ fieldname: "workspace", label: __("Workspace"), fieldtype: "Link", options: "Muster Workspace" },
		{ fieldname: "project", label: __("Project"), fieldtype: "Data" },
	],
	formatter(value, row, column, data, default_formatter) {
		if (column.fieldname !== "actions" || !data || !/^[0-9a-f]{64}$/.test(data.work || "")) {
			return default_formatter(value, row, column, data);
		}
		const button = (action, label, primary) =>
			`<button class="btn btn-xs ${primary ? "btn-primary" : "btn-default"}" style="margin-right:4px"` +
			` data-muster-action="${action}" data-muster-work="${data.work}">${__(label)}</button>`;
		return data.kind === "needs_you"
			? button("approve", "Approve", true) + button("return", "Send back") + button("cancel", "Cancel")
			: button("retry", "Retry", true) + button("cancel", "Cancel");
	},
	onload(report) {
		const call = (method, args) =>
			frappe.call({ method: "muster_enterprise.api." + method, args, freeze: true }).then(() => {
				frappe.show_alert({ message: __("Done"), indicator: "green" });
				report.refresh();
			});
		$(report.page.wrapper).on("click", "[data-muster-action]", (event) => {
			const action = event.currentTarget.dataset.musterAction;
			const work = event.currentTarget.dataset.musterWork;
			if (action === "retry") call("delegation_retry", { work });
			if (action === "approve") call("delegation_review", { work, verdict: "approve" });
			if (action === "return") {
				frappe.prompt(
					{ fieldname: "note", label: __("What should change?"), fieldtype: "Small Text", reqd: 1 },
					(values) => call("delegation_review", { work, verdict: "return", note: values.note }),
					__("Send back"), __("Send back"));
			}
			if (action === "cancel") {
				frappe.prompt(
					{ fieldname: "reason", label: __("Reason (optional)"), fieldtype: "Small Text" },
					(values) => call("delegation_cancel", { work, reason: values.reason || "" }),
					__("Cancel this work and its parts?"), __("Cancel work"));
			}
		});
	},
};

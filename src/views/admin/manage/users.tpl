<div class="manage-users d-flex flex-column gap-2 px-lg-4">

	<div class="d-flex border-bottom py-2 m-0 sticky-top acp-page-main-header align-items-center justify-content-between flex-wrap gap-2">
		<div class="">
			<h4 class="fw-bold tracking-tight mb-0">[[admin/manage/users:manage-users]]</h4>
		</div>
		<div class="d-flex align-items-center gap-3 flex-wrap">
			<div class="d-flex gap-1 align-items-stretch flex-wrap">
				<div class="input-group flex-nowrap w-auto">
					<input type="text" class="form-control form-control-sm w-auto" placeholder="[[global:search]]" id="user-search" value="{query}">
					<span class="input-group-text px-2 search-button"><i class="fa fa-search"></i></span>
				</div>
				<select id="user-search-by" class="form-select form-select-sm w-auto">
					<option value="username" {{{if searchBy_username}}}selected{{{end}}}>[[admin/manage/users:search.username]]</option>
					<option value="email" {{{if searchBy_email}}}selected{{{end}}}>[[admin/manage/users:search.email]]</option>
					<option value="uid" {{{if searchBy_uid}}}selected{{{end}}}>[[admin/manage/users:search.uid]]</option>
					<option value="ip" {{{if searchBy_ip}}}selected{{{end}}}>[[admin/manage/users:search.ip]]</option>
				</select>
				<select id="results-per-page" class="form-select form-select-sm w-auto">
					<option value="50">[[admin/manage/users:50-per-page]]</option>
					<option value="100">[[admin/manage/users:100-per-page]]</option>
					<option value="250">[[admin/manage/users:250-per-page]]</option>
					<option value="500">[[admin/manage/users:500-per-page]]</option>
				</select>
				<div class="btn-group" id="filter-by">
					<button type="button" class="btn btn-light btn-sm dropdown-toggle" data-bs-toggle="dropdown">
						[[admin/manage/users:filter-by]] <span class="caret"></span>
					</button>
					<ul class="dropdown-menu" role="menu">
						<li data-filter-by="unverified" role="presentation">
							<a class="dropdown-item" role="menuitem" href="#"><i class="fa fa-fw {{{ if filterBy_unverified }}}fa-check{{{end}}}"></i>[[admin/manage/users:pills.unvalidated]]</a>
						</li>
						<li data-filter-by="verified" role="presentation">
							<a class="dropdown-item" role="menuitem" href="#"><i class="fa fa-fw {{{ if filterBy_verified }}}fa-check{{{end}}}"></i>[[admin/manage/users:pills.validated]]</a>
						</li>
						<li data-filter-by="banned" role="presentation">
							<a class="dropdown-item" role="menuitem" href="#"><i class="fa fa-fw {{{ if filterBy_banned }}}fa-check{{{end}}}"></i>[[admin/manage/users:pills.banned]]</a>
						</li>
					</ul>
				</div>
			</div>

			<div class="">
				<div class="btn-group">
					<button class="btn btn-primary btn-sm dropdown-toggle" id="action-dropdown" data-bs-toggle="dropdown" type="button" disabled="disabled">[[admin/manage/users:edit]] <span class="caret"></span></button>
					<ul class="dropdown-menu dropdown-menu-end p-1">
						<li><a href="#" class="dropdown-item rounded-1 validate-email"><i class="fa fa-fw fa-check"></i> [[admin/manage/users:validate-email]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 send-validation-email"><i class="fa fa-fw fa-mail-forward"></i> [[admin/manage/users:send-validation-email]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 password-reset-email"><i class="fa fa-fw fa-key"></i> [[admin/manage/users:password-reset-email]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 force-password-reset"><i class="fa fa-fw fa-unlock-alt"></i> [[admin/manage/users:force-password-reset]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 manage-groups"><i class="fa fa-fw fa-users"></i> [[admin/manage/users:manage-groups]]</a></li>
						<li class="dropdown-divider"></li>
						<li><a href="#" class="dropdown-item rounded-1 ban-user"><i class="fa fa-fw fa-gavel"></i> [[admin/manage/users:ban]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 ban-user-temporary"><i class="fa fa-fw fa-clock-o"></i> [[admin/manage/users:temp-ban]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 unban-user"><i class="fa fa-fw fa-comment-o"></i> [[admin/manage/users:unban]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 reset-lockout"><i class="fa fa-fw fa-unlock"></i> [[admin/manage/users:reset-lockout]]</a></li>
						<li class="divider"></li>
						<li><a href="#" class="dropdown-item rounded-1 delete-user"><i class="fa fa-fw fa-trash-o"></i> [[admin/manage/users:delete]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 delete-user-content"><i class="fa fa-fw fa-trash-o"></i> [[admin/manage/users:delete-content]]</a></li>
						<li><a href="#" class="dropdown-item rounded-1 delete-user-and-content"><i class="fa fa-fw fa-trash-o"></i> [[admin/manage/users:purge]]</a></li>
					</ul>
				</div>
				<div class="btn-group">
					<button class="btn btn-light btn-sm dropdown-toggle" data-bs-toggle="dropdown" type="button"><i class="fa fa-gear text-primary"></i></button>
					<ul class="dropdown-menu dropdown-menu-end p-1">
						<li><a class="dropdown-item rounded-1" href="#" data-action="create">[[admin/manage/users:create]]</a></li>
						{{{ if showInviteButton }}}<li><a class="dropdown-item rounded-1" href="#" component="user/invite">[[admin/manage/users:invite]]</a></li>{{{ end }}}
						<li><a target="_blank" href="#" class="dropdown-item rounded-1 export-csv">[[admin/manage/users:download-csv]]</a></li>
					</ul>
				</div>
			</div>
		</div>
	</div>

	<div class="row">
		<div class="col-lg-12">
			<div class="search {search_display}">
				<i class="fa fa-spinner fa-spin hidden"></i>

				<div id="user-found-notify" class="badge text-bg-light {{{if !matchCount}}}hidden{{{end}}}">[[admin/manage/users:alerts.x-users-found, {matchCount}, {timing}]]</div>

				<div id="user-notfound-notify" class="badge text-bg-warning {{{if !query}}}hidden{{{end}}} {{{if matchCount}}}hidden{{{end}}}">[[admin/manage/users:search.not-found]]</div>
			</div>

			<div class="table-responsive">
				<table class="table users-table text-sm">
					<thead>
						<tr>
							<th><input component="user/select/all" type="checkbox"/></th>
							<th class="text-end text-muted">[[admin/manage/users:users.uid]]</th>
							<th class="text-muted">[[admin/manage/users:users.username]]</th>
							<th class="text-muted">[[admin/manage/users:users.email]]</th>
							<th class="text-muted">[[admin/manage/users:users.ip]]</th>
							<th data-sort="postcount" class="text-end pointer text-nowrap">[[admin/manage/users:users.postcount]] {{{if sort_postcount}}}<i class="fa fa-sort-{{{if reverse}}}down{{{else}}}up{{{end}}}">{{{end}}}</th>
							<th data-sort="reputation" class="text-end pointer text-nowrap">[[admin/manage/users:users.reputation]] {{{if sort_reputation}}}<i class="fa fa-sort-{{{if reverse}}}down{{{else}}}up{{{end}}}">{{{end}}}</th>
							<th data-sort="flags" class="text-end pointer text-nowrap">[[admin/manage/users:users.flags]] {{{if sort_flags}}}<i class="fa fa-sort-{{{if reverse}}}down{{{else}}}up{{{end}}}">{{{end}}}</th>
							<th data-sort="joindate" class="pointer text-nowrap">[[admin/manage/users:users.joined]] {{{if sort_joindate}}}<i class="fa fa-sort-{{{if reverse}}}down{{{else}}}up{{{end}}}">{{{end}}}</th>
							<th data-sort="lastonline" class="pointer text-nowrap">[[admin/manage/users:users.last-online]] {{{if sort_lastonline}}}<i class="fa fa-sort-{{{if reverse}}}down{{{else}}}up{{{end}}}">{{{end}}}</th>
						</tr>
					</thead>
					<tbody>
						{{{ each users }}}
						<tr class="user-row">
							<th><input component="user/select/single" data-uid="{users.uid}" type="checkbox"/></th>
							<td class="text-end">{users.uid}</td>
							<td>
								<i title="[[admin/manage/users:users.banned]]" class="ban fa fa-gavel text-danger{{{ if !users.banned }}} hidden{{{ end }}}"></i>
								<i class="administrator fa fa-shield text-success{{{ if !users.administrator }}} hidden{{{ end }}}"></i>
								<a href="{config.relative_path}/user/{users.userslug}"> {users.username}</a>
							</td>
						<td>
							<div class="d-flex flex-column gap-1">
								<div class="d-flex align-items-center gap-2 flex-wrap">
									<span component="email/status" class="badge email-status
										{{{ if (users.emailStatus == "validated") }}}text-bg-success{{{ end }}}
										{{{ if (users.emailStatus == "pending") }}}text-bg-warning{{{ end }}}
										{{{ if (users.emailStatus == "expired") }}}text-bg-danger{{{ end }}}
										{{{ if (users.emailStatus == "missing") }}}text-bg-secondary{{{ end }}}"
										data-email-status="{users.emailStatus}"
										data-email-pending="{users.emailPending}"
										data-email-pending-expires="{users.emailPendingExpires}">
										{{{ if (users.emailStatus == "validated") }}}[[admin/manage/users:email-status.validated]]{{{ end }}}
										{{{ if (users.emailStatus == "pending") }}}[[admin/manage/users:email-status.pending]]{{{ end }}}
										{{{ if (users.emailStatus == "expired") }}}[[admin/manage/users:email-status.expired]]{{{ end }}}
										{{{ if (users.emailStatus == "missing") }}}[[admin/manage/users:email-status.missing]]{{{ end }}}
									</span>
									{{{ if users.emailDisplay }}}
									<span class="email-display">{users.emailDisplay}</span>
									{{{ else }}}
									<em class="text-muted">[[admin/manage/users:users.no-email]]</em>
									{{{ end }}}
								</div>
								{{{ if (users.emailStatus == "validated") }}}
								{{{ if users.emailPending }}}
								<small class="text-muted email-pending-change">[[admin/manage/users:email-status.pending-change, {users.emailPending}]]</small>
								{{{ end }}}
								{{{ end }}}
							</div>
						</td>
							<td>{users.ip}</td>
							<td class="text-end">{users.postcount}</td>
							<td class="text-end">{users.reputation}</td>
							<td class="text-end">{{{ if users.flags }}}{users.flags}{{{ else }}}0{{{ end }}}</td>
							<td><span class="timeago" title="{users.joindateISO}"></span></td>
							<td><span class="timeago" title="{users.lastonlineISO}"></span></td>
						</tr>
						{{{ end }}}
					</tbody>
				</table>
			</div>

			<!-- IMPORT admin/partials/paginator.tpl -->
		</div>
	</div>
</div>

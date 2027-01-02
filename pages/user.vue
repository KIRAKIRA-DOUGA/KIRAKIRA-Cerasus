<script lang="ts">
	export const tabs = [
		{ id: "", icon: "home" }, // 首页，Markdown自我介绍放在顶部（类似GitHub），下方为显示用户发布的所有内容，类似于「关注（/feed/following）」页面
		{ id: "videos", name: "video", icon: "movie" }, // 视频
		// { id: "series", icon: "video_library" }, // 系列
		// { id: "posts", name: "post", icon: "post" }, // 帖子
		// { id: "audios", icon: "music" }, // 音频
		// { id: "albums", icon: "photo_library" }, // 相簿或者相册，类似QQ空间相册，所有帖子配图默认也会放在这里，相簿名称可以直接叫「帖子」。
		{ id: "collections", name: "collection.title", icon: "star" },
	];
</script>

<script setup lang="ts">
	definePageMeta({
		pageTransition: {
			name: "page-jump-in",
			mode: "out-in",
		},
		async middleware(to, from) {
			const { tabs } = await import("./user.vue");
			if (to.meta.pageTransition && typeof to.meta.pageTransition !== "boolean") {
				const [path, prevPath] = [removeI18nPrefix(to.path), removeI18nPrefix(from.path)];
				if (path.startsWith("/user/") && prevPath.startsWith("/user/")) {
					const [tab, prevTab] = [path.split("/")[3], prevPath.split("/")[3]];
					const [index, prevIndex] = [tabs.findIndex(i => i.id === tab), tabs.findIndex(i => i.id === prevTab)];
					if (index !== prevIndex)
						to.meta.pageTransition.name = index > prevIndex ? "right" : index < prevIndex ? "left" : "";
				} else
					to.meta.pageTransition.name = "page-jump-in";
			}
		},
	});

	const { t } = useI18n();
	const selfUserInfoStore = useSelfUserInfoStore();

	const route = useRoute();
	const urlUid = computed(() => route.params.uid ? Number(route.params.uid) : undefined);
	const viewerUid = computed(() => selfUserInfoStore.userInfo.uid);
	const actionMenu = ref<FlyoutModel>();
	const currentTab = computed(() => currentUserTab());

	// /user 的旧会话可能没有初始化标识。等待侧栏完成验证，不能用 UID Cookie 猜测身份。
	watch([urlUid, viewerUid], ([uid, viewer]) => {
		if (uid === undefined && viewer !== undefined && getLocaleRouteSlug(route)[0] === "user")
			navigate(`/user/${viewer}`, { replace: true });
	});

	const headerCookie = useRequestHeaders(["cookie"]);
	const { data, error } = await useAsyncData(() => `user-profile-${urlUid.value}`, async () => {
		const uid = urlUid.value;
		if (uid === undefined) return { uid };
		const viewer = viewerUid.value;
		const { success, result, isBlocked } = await api.user.getUserInfo({ uid }, headerCookie);
		if (isBlocked || uid === 0 && !success)
			throw createError({ status: 404, data: { type: "user" } });
		if (!success || !result) throw createError({ status: 502 });
		const { avatar, username, userNickname, gender, roles, signature, userCreateDateTime } = result;
		return {
			uid, viewer, avatar, username, userNickname, gender, roles, signature, userCreateDateTime,
			isSelf: result.isSelf,
			isFollowing: viewer === undefined ? undefined : result.isFollowing,
		};
	});
	if (error.value) throw error.value;
	watch(error, value => {
		if (value) showError(value);
	});

	const profile = computed(() => data.value?.uid === urlUid.value ? data.value : undefined);
	const isSelf = computed(() => {
		if (selfUserInfoStore.displayUser) return selfUserInfoStore.displayUser.uid === urlUid.value;
		return !selfUserInfoStore.isSessionChecked && profile.value?.isSelf === true;
	});
	const showActions = computed(() => selfUserInfoStore.isSessionChecked || !!selfUserInfoStore.displayUser || isSelf.value);
	const { isFollowing } = useUserRelationship(() => profile.value, "user");
	watch([urlUid, viewerUid], () => actionMenu.value = undefined);

	const titleUserNickname = computed(() => profile.value?.userNickname ? t("user_page.title_affix", [profile.value.userNickname]) : "");
	useHead({ title: titleUserNickname });

	/**
	 * 屏蔽一个用户
	 */
	async function blockUser() {
		try {
			if (!selfUserInfoStore.isLoggedIn) {
				useEvent("app:requestLogin");
				return;
			}
			const blockUid = urlUid.value;

			if (blockUid == null || blockUid <= 0) {
				console.error("ERROR", "屏蔽用户的 UID 格式不正确，不能为空或小于等于零");
				useToast(t("block_and_hide.toasts.invalid_block_uid"), "error", 5000);
				return;
			}

			if (selfUserInfoStore.userInfo.uid === blockUid) {
				console.error("ERROR", "不能屏蔽自己");
				useToast(t("block_and_hide.toasts.block_yourself"), "error", 5000);
				return;
			}

			const blockUserByUidRequest: BlockUserByUidRequestDto = {
				blockUid,
			};
			const blockUserResult = await api.block.blockUserController(blockUserByUidRequest);
			if (blockUserResult.success) {
				useToast(t("block_and_hide.toasts.block_successfully"), "success");
				navigate("/");
			} else {
				console.error("ERROR", "屏蔽用户失败");
				useToast(t("block_and_hide.toasts.block_failed"), "error", 5000);
			}
		} catch (error) {
			console.error("ERROR", "屏蔽用户时出错", error);
			useToast(t("block_and_hide.toasts.block_error"), "error", 5000);
		}
	}
</script>

<template>
	<div>
		<ContentUnavailable v-if="urlUid === undefined && !selfUserInfoStore.isLoggedIn" icon="person" :title="$t('please_login')" page needLogin />
		<header v-if="urlUid !== undefined">
			<div>
				<div class="content">
					<UserContent
						:avatar="profile?.avatar"
						:username="profile?.username"
						:nickname="profile?.userNickname"
						:gender="profile?.gender"
						:roles="profile?.roles"
						size="huge"
						avatarFullWidth
					>
						{{ profile?.signature }}
						<template #actionButtons>
							<div v-if="showActions" class="actions">
								<!-- <SoftButton v-tooltip:y="'私信'" icon="email" /> -->
								<SoftButton
									v-if="!isSelf"
									v-tooltip:y="$t('more')"
									icon="more_vert"
									@click="e => actionMenu = [e, 'y']"
								/>
								<Menu v-if="!isSelf" v-model="actionMenu">
									<MenuItem icon="groups">{{ $t("add_to_group") }}</MenuItem>
									<MenuItem icon="badge">{{ $t("modify_memo") }}</MenuItem>
									<hr />
									<MenuItem icon="flag">{{ $t("report") }}</MenuItem>
									<MenuItem icon="block" @click="blockUser">{{ $t("block_and_hide.block.user") }}</MenuItem>
								</Menu>
								<FollowButton v-if="!isSelf" :uid="urlUid" :isFollowing />
								<SoftButton v-if="isSelf" href="/settings/profile" icon="edit" />
							</div>
						</template>
					</UserContent>
				</div>
				<TabBar v-model="currentTab">
					<TabItem v-for="tab in tabs" :id="tab.id" :key="tab.id" :icon="tab.icon" :to="`/user/${urlUid}/${tab.id}`">{{ $t(tab.name || "home", 2) }}</TabItem>
				</TabBar>
			</div>
		</header>
		<div v-if="urlUid !== undefined && !error" class="slot">
			<NuxtPage :isSelf :userJoinDate="profile?.userCreateDateTime" />
		</div>
	</div>
</template>

<style scoped lang="scss">
	$header-height: 134px;
	$main-margin-top: 32px;

	header {
		@include card-shadow;
		@include page-padding-x;
		// position: sticky;
		// top: 0;
		// z-index: 4;
		background-color: c(surface-color);
	}

	.content {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		justify-content: space-between;
		align-items: start;
		padding: 16px 0;

		@include not-mobile {
			.user-content.huge:deep(.user-avatar) {
				--size: 100px;
				margin-top: -100px;
				border: 4px solid c(main-bg);
			}
		}

		.actions {
			display: flex;
			gap: 16px;
			justify-content: end;
			align-items: center;
			margin-left: auto;

			.soft-button {
				--ripple-size: var(--wrapper-size);
			}
		}

		.user-content {
			flex-grow: 1;
		}
	}

	.tab-bar {
		--clipped: true;
		--loose: true;
		--size: big;
		margin: 0 (-$page-padding-x);

		&:deep(.items) {
			padding: 0 $page-padding-x;
		}
	}

	.slot:deep(.container) {
		display: flex;
		gap: 20px;
		align-items: start;
		padding: $main-margin-top $page-padding-x;

		@include tablet {
			flex-direction: column-reverse;
			padding: $page-padding-x-tablet;

			.toolbox-card {
				width: 100%;
			}
		}

		@include mobile {
			padding: $page-padding-x-mobile;
		}

		> .left,
		> .right {
			flex-shrink: 0;

			@include computer {
				position: sticky;
				top: $header-height + $main-margin-top;
			}
		}

		> .center {
			width: 100%;
		}

		&:has(> .center):has(> .left):has(> .right) {
			@media (width < 1280px) {
				flex-direction: column;

				.toolbox-card {
					width: 100%;
				}

				> .left,
				> .right {
					position: static;
				}

				> .right {
					order: 1;
				}

				> .center {
					order: 2;
				}
			}
		}

		.sort {
			grid-template-columns: repeat(2, 1fr);
		}
	}

	header,
	main {
		@include tablet {
			padding: 0 $page-padding-x-tablet;

			.tab-bar {
				margin: 0 (-$page-padding-x-tablet);

				&:deep(.items) {
					padding: 0 $page-padding-x-tablet;
				}
			}
		}

		@include mobile {
			padding: 0 $page-padding-x-mobile;

			.tab-bar {
				margin: 0 (-$page-padding-x-mobile);

				&:deep(.items) {
					padding: 0 calc($page-padding-x-mobile / 2);
				}
			}
		}
	}
</style>

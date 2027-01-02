import type * as _block from "api/BlockList/BlockControllerDto";
import type * as _browsingHistory from "api/BrowsingHistory/BrowsingHistoryControllerDto";
import type * as _videoComment from "api/Comment/VideoCommentControllerDto";
import type * as _danmaku from "api/Danmaku/DanmakuControllerDto";
import type * as _feed from "api/Feed/FeedControllerDto";
import type * as _rbac from "api/Rbac/RbacControllerDto";
import type * as _user from "api/User/UserControllerDto";
import type * as _video from "api/Video/VideoControllerDto";
import type * as _videoTag from "api/VideoTag/VideoTagControllerDto";

/*
 * 此处声明与后端 API 相关的全局类型。
 */
declare global {
	// BrowsingHistoryControllerDto
	type GetUserBrowsingHistoryWithFilterRequestDto = _browsingHistory.GetUserBrowsingHistoryWithFilterRequestDto;
	type GetUserBrowsingHistoryWithFilterResponseDto = _browsingHistory.GetUserBrowsingHistoryWithFilterResponseDto;

	// VideoCommentControllerDto
	type AdminDeleteVideoCommentRequestDto = _videoComment.AdminDeleteVideoCommentRequestDto;
	type CancelVideoCommentDownvoteRequestDto = _videoComment.CancelVideoCommentDownvoteRequestDto;
	type CancelVideoCommentUpvoteRequestDto = _videoComment.CancelVideoCommentUpvoteRequestDto;
	type DeleteSelfVideoCommentRequestDto = _videoComment.DeleteSelfVideoCommentRequestDto;
	type EmitVideoCommentDownvoteRequestDto = _videoComment.EmitVideoCommentDownvoteRequestDto;
	type EmitVideoCommentRequestDto = _videoComment.EmitVideoCommentRequestDto;
	type EmitVideoCommentUpvoteRequestDto = _videoComment.EmitVideoCommentUpvoteRequestDto;
	type GetVideoCommentByKvidRequestDto = _videoComment.GetVideoCommentByKvidRequestDto;
	type GetVideoCommentByKvidResponseDto = _videoComment.GetVideoCommentByKvidResponseDto;
	type VideoCommentResult = _videoComment.VideoCommentResult;

	// DanmakuControllerDto
	type EmitDanmakuRequestDto = _danmaku.EmitDanmakuRequestDto;
	type GetDanmakuByKvidRequestDto = _danmaku.GetDanmakuByKvidRequestDto;

	// UserControllerDto
	type AdminClearUserInfoRequestDto = _user.AdminClearUserInfoRequestDto;
	type AdminGetUserInfoResponseDto = _user.AdminGetUserInfoResponseDto;
	type ApproveUserInfoRequestDto = _user.ApproveUserInfoRequestDto;
	type CheckInvitationCodeRequestDto = _user.CheckInvitationCodeRequestDto;
	type CheckUserHave2FARequestDto = _user.CheckUserHave2FARequestDto;
	type CheckUserHave2FAResponseDto = _user.CheckUserHave2FAResponseDto;
	type CheckUsernameRequestDto = _user.CheckUsernameRequestDto;
	type ConfirmUserTotpAuthenticatorRequestDto = _user.ConfirmUserTotpAuthenticatorRequestDto;
	type DeleteTotpAuthenticatorByTotpVerificationCodeRequestDto = _user.DeleteTotpAuthenticatorByTotpVerificationCodeRequestDto;
	type DeleteUserEmailAuthenticatorRequestDto = _user.DeleteUserEmailAuthenticatorRequestDto;
	type ForgotPasswordRequestDto = _user.ForgotPasswordRequestDto;
	type GetBlockedUserResponseDto = _user.GetBlockedUserResponseDto;
	type GetMyInvitationCodeResponseDto = _user.GetMyInvitationCodeResponseDto;
	type GetSelfUserInfoByUuidRequestDto = _user.GetSelfUserInfoByUuidRequestDto;
	type GetSelfUserInfoByUuidResponseDto = _user.GetSelfUserInfoByUuidResponseDto;
	type GetUserBootstrapDataByHintRequestDto = _user.GetUserBootstrapDataByHintRequestDto;
	type GetUserBootstrapDataByHintResponseDto = _user.GetUserBootstrapDataByHintResponseDto;
	type GetUserInfoByUidRequestDto = _user.GetUserInfoByUidRequestDto;
	type GetUserInfoByUidResponseDto = _user.GetUserInfoByUidResponseDto;
	type GetUserSettingsRequestDto = _user.GetUserSettingsRequestDto;
	type GetUserSettingsResponseDto = _user.GetUserSettingsResponseDto;
	type SendGeneral2FAEmailVerificationCodeRequestDto = _user.SendGeneral2FAEmailVerificationCodeRequestDto;
	type SendGeneralEmailVerificationCodeRequestDto = _user.SendGeneralEmailVerificationCodeRequestDto;
	type UpdateOrCreateUserInfoRequestDto = _user.UpdateOrCreateUserInfoRequestDto;
	type UpdateOrCreateUserSettingsRequestDto = _user.UpdateOrCreateUserSettingsRequestDto;
	type UpdateUserEmailRequestDto = _user.UpdateUserEmailRequestDto;
	type UpdateUserPasswordRequestDto = _user.UpdateUserPasswordRequestDto;
	type UserEmailExistsCheckRequestDto = _user.UserEmailExistsCheckRequestDto;
	type UserLinkedAccountsVisibilitiesSettingDto = _user.UserLinkedAccountsVisibilitiesSettingDto;
	type UserLoginRequestDto = _user.UserLoginRequestDto;
	type UserPrivaryVisibilitiesSettingDto = _user.UserPrivaryVisibilitiesSettingDto;
	type UserRegistrationRequestDto = _user.UserRegistrationRequestDto;

	// VideoControllerDto
	type ApprovePendingReviewVideoRequestDto = _video.ApprovePendingReviewVideoRequestDto;
	type CheckVideoExistRequestDto = _video.CheckVideoExistRequestDto;
	type DeleteVideoRequestDto = _video.DeleteVideoRequestDto;
	type GetVideoByKvidRequestDto = _video.GetVideoByKvidRequestDto;
	type GetVideoByKvidResponseDto = _video.GetVideoByKvidResponseDto;
	type GetVideoByUidRequestDto = _video.GetVideoByUidRequestDto;
	type GetVideoByUidResponseDto = _video.GetVideoByUidResponseDto;
	type PendingReviewVideoResponseDto = _video.PendingReviewVideoResponseDto;
	type SearchVideoByKeywordRequestDto = _video.SearchVideoByKeywordRequestDto;
	type SearchVideoByKeywordResponseDto = _video.SearchVideoByKeywordResponseDto;
	type SearchVideoByVideoTagIdRequestDto = _video.SearchVideoByVideoTagIdRequestDto;
	type ThumbVideoResponseDto = _video.ThumbVideoResponseDto;
	type UploadVideoRequestDto = _video.UploadVideoRequestDto;

	// VideoTagControllerDto
	type CreateVideoTagRequestDto = _videoTag.CreateVideoTagRequestDto;
	type GetVideoTagByTagIdRequestDto = _videoTag.GetVideoTagByTagIdRequestDto;
	type VideoTag = _videoTag.VideoTag;

	// FeedControllerDto
	type FollowingUploaderRequestDto = _feed.FollowingUploaderRequestDto;
	type UnfollowingUploaderRequestDto = _feed.UnfollowingUploaderRequestDto;

	// BlockControllerDto
	type AddRegexRequestDto = _block.AddRegexRequestDto;
	type BlockKeywordRequestDto = _block.BlockKeywordRequestDto;
	type BlockTagRequestDto = _block.BlockTagRequestDto;
	type BlockUserByUidRequestDto = _block.BlockUserByUidRequestDto;
	type GetBlockListRequestDto = _block.GetBlockListRequestDto;
	type GetBlockListResponseDto = _block.GetBlockListResponseDto;
	type HideUserByUidRequestDto = _block.HideUserByUidRequestDto;
	type RemoveRegexRequestDto = _block.RemoveRegexRequestDto;
	type ShowUserByUidRequestDto = _block.ShowUserByUidRequestDto;
	type UnblockKeywordRequestDto = _block.UnblockKeywordRequestDto;
	type UnblockTagRequestDto = _block.UnblockTagRequestDto;
	type UnblockUserByUidRequestDto = _block.UnblockUserByUidRequestDto;

	// RbacControllerDto
	type AdminUpdateUserRoleRequestDto = _rbac.AdminUpdateUserRoleRequestDto;
}

import { extractGoogleLinks, googleKindLabel } from '@shared/types/lms/google-links';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, View } from 'react-native';
import { canSubmit, isPending, statusBadge, subStatus } from '@/components/AssignmentItem';
import { Markdown } from '@/components/Markdown';
import { openExternal } from '@/components/MaterialViewer';
import { Button, Card, ErrorView, Icon, Input, LoadingView, Pill, ProgressBar, Row, Screen, T } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { useBuddy, useBuddyScreen } from '@/lib/buddy/BuddyProvider';
import { endpoints } from '@/lib/api';
import { isApiError } from '@/lib/api/errors';
import type { StudentAssignment } from '@/lib/api/types';
import { clearDraft, loadDraft, saveDraft } from '@/lib/drafts';
import { formatDate, useI18n } from '@/lib/i18n';
import { errorText } from '@/lib/labels';
import { radius, space, useTheme } from '@/lib/theme';
import { pickedImageFile } from '@/lib/uploadName';

const MAX_BYTES = 10 * 1024 * 1024;
const isHttpUrl = (v: string) => /^https?:\/\/\S+$/i.test(v.trim());

/** Finds the course of an assignment opened by a futureup://assignment/:id link without courseId. */
async function resolveCourseId(assignmentId: string): Promise<string> {
  const all = await endpoints.myAssignments();
  const hit = all.find((a) => a.id === assignmentId);
  if (!hit) throw Object.assign(new Error('not found'), { status: 404 });
  return hit.courseId;
}

export default function AssignmentScreen() {
  const params = useLocalSearchParams<{ assignmentId: string; courseId?: string }>();
  const { assignmentId } = params;
  const q = useQuery({
    queryKey: qk.assignment(assignmentId),
    queryFn: async () => {
      const courseId = params.courseId || (await resolveCourseId(assignmentId));
      return endpoints.assignment(courseId, assignmentId);
    },
  });
  useActivitySection('assignment', q.data?.courseId);
  useBuddyScreen(q.data ? { section: 'assignment', courseId: q.data.courseId, assignmentId, title: q.data.title, done: !isPending(q.data) } : null);
  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  return <AssignmentBody a={q.data!} refreshing={q.isRefetching} onRefresh={() => q.refetch()} />;
}

function AssignmentBody({ a, refreshing, onRefresh }: { a: StudentAssignment; refreshing: boolean; onRefresh: () => void }) {
  const assignmentId = a.id;
  const { t, tField, dateLocale } = useI18n();
  const { c } = useTheme();
  const qc = useQueryClient();
  const buddy = useBuddy();

  // Form starts from the local draft, otherwise from the previous submission (re-submission)
  const [initial] = useState(() => {
    const d = loadDraft(assignmentId);
    const s = a.submission;
    const st = subStatus(a);
    return {
      linkUrl: d?.linkUrl ?? s?.linkUrl ?? '',
      text: d?.text ?? s?.text ?? '',
      // a shown submission file is a signed (expiring) URL: never resend it, attach the file again
      fileUrl: d?.fileUrl ?? '',
      fileName: d?.fileName ?? '',
      formOpen: !!d || !s || st === 'NOT_SUBMITTED' || st === 'RETURNED',
    };
  });
  const [linkUrl, setLinkUrl] = useState(initial.linkUrl);
  const [text, setText] = useState(initial.text);
  const [fileUrl, setFileUrl] = useState(initial.fileUrl);
  const [fileName, setFileName] = useState(initial.fileName);
  const [formOpen, setFormOpen] = useState(initial.formOpen);
  const [upload, setUpload] = useState<{ progress: number; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState(false);

  // Local draft: saved while typing, removed after a successful submit
  useEffect(() => {
    if (!formOpen) return;
    const id = setTimeout(() => saveDraft(assignmentId, { text, linkUrl, fileUrl, fileName }), 400);
    return () => clearTimeout(id);
  }, [assignmentId, text, linkUrl, fileUrl, fileName, formOpen]);

  const submit = useMutation({
    mutationFn: (x: StudentAssignment) => endpoints.submitAssignment(x.courseId, x.id, {
      linkUrl: linkUrl.trim() || undefined, fileUrl: fileUrl.trim() || undefined, text: text.trim() ? text : undefined,
    }),
    onSuccess: () => {
      buddy.submitted(assignmentId);
      clearDraft(assignmentId);
      setOkMsg(true);
      setFormOpen(false);
      setError(null);
      qc.invalidateQueries({ queryKey: qk.assignment(assignmentId) });
      qc.invalidateQueries({ queryKey: ['assignments'] });
      qc.invalidateQueries({ queryKey: qk.habit });
      if (a?.lessonId) qc.invalidateQueries({ queryKey: qk.lesson(a.courseId, a.lessonId) });
    },
    onError: (e) => {
      if (isApiError(e) && e.isNetwork) setError(t('mSubmitOffline'));
      else setError(errorText(e, t, 'asgSubmitFailed'));
    },
  });

  const doUpload = async (file: { uri: string; name: string; type: string; size?: number | null }) => {
    if (file.size && file.size > MAX_BYTES) { setError(t('mFileTooLarge')); return; }
    setError(null);
    setUpload({ progress: 0, name: file.name });
    try {
      const res = await endpoints.uploadFile({ uri: file.uri, name: file.name, type: file.type }, (p) => setUpload({ progress: p, name: file.name }));
      setFileUrl(res.url);
      setFileName(res.name || file.name);
    } catch (e) {
      if (isApiError(e) && e.status === 404) setError(t('mUploadUnavailable'));
      else setError(errorText(e, t, 'mUploadFailed'));
    } finally {
      setUpload(null);
    }
  };

  const pickImage = async (camera: boolean) => {
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { Alert.alert(t('mPermissionNeeded'), t(camera ? 'mCameraPermission' : 'mPhotosPermission')); return; }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8 };
    const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled || !r.assets?.[0]) return;
    const x = r.assets[0];
    // quality 0.8 re-encodes (HEIC -> JPEG): name and type follow the encoded file, not the original
    const { name, type } = pickedImageFile(x);
    await doUpload({ uri: x.uri, name, type, size: x.fileSize });
  };

  const pickDocument = async () => {
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.[0]) return;
    const x = r.assets[0];
    await doUpload({ uri: x.uri, name: x.name, type: x.mimeType || 'application/octet-stream', size: x.size });
  };

  const x = a;
  const status = subStatus(x);
  const sub = x.submission;
  const badge = statusBadge(x, t);
  const templates = extractGoogleLinks(x.description);
  const linkInvalid = !!linkUrl.trim() && !isHttpUrl(linkUrl);

  const onSubmit = () => {
    if (!linkUrl.trim() && !fileUrl.trim() && !text.trim()) return setError(t('provideAtLeastOne'));
    if (linkInvalid) return setError(t('asgInvalidUrl'));
    submit.mutate(x);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: t('mAssignment') }} />
      <Screen refreshing={refreshing} onRefresh={onRefresh} testID="assignment-screen">
        <View style={{ gap: space.sm }}>
          <Pill label={badge.label} tone={badge.tone} testID="asg-status" />
          <T v="h2" testID="assignment-title">{x.title}</T>
          {x.course ? <T v="small">{tField(x.course, 'title')}</T> : null}
          {x.lesson ? (
            <Button small kind="ghost" icon="book-outline" style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }}
              title={`${t('lesson')} ${x.lessonNumber ? `${x.lessonNumber}: ` : ''}${tField(x.lesson, 'title')}`}
              onPress={() => router.push(`/course/${x.courseId}/lesson/${x.lesson!.id}`)} />
          ) : null}
          <Row style={{ flexWrap: 'wrap' }} gap={space.md}>
            {x.dueDate ? <Row gap={4}><Icon name="calendar-outline" size={14} color={x.isOverdue ? c.danger : c.textMuted} /><T v="small" color={x.isOverdue ? c.danger : undefined}>{t('due')} {formatDate(x.dueDate, dateLocale, true)}{x.isOverdue ? ` · ${t('overdueLabel')}` : ''}</T></Row> : null}
            <Row gap={4}><Icon name="ribbon-outline" size={14} color={c.textMuted} /><T v="small">{t('maxScore')} {x.maxScore}</T></Row>
            {x.teacher ? <T v="small">{t('by')} {tField(x.teacher, 'name')}</T> : null}
          </Row>
        </View>

        {okMsg ? (
          <View testID="asg-submitted-ok" style={{ backgroundColor: c.successBg, borderRadius: radius.md, padding: space.md, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Icon name="checkmark-circle" size={18} color={c.success} />
            <T color={c.success} style={{ flex: 1 }}>{t('asgSubmittedOk')}</T>
          </View>
        ) : null}

        {(status === 'GRADED' || status === 'RETURNED') && sub ? (
          <Card style={{ backgroundColor: status === 'GRADED' ? c.successBg : c.warningBg, borderColor: 'transparent' }}>
            {status === 'RETURNED' ? <T style={{ fontWeight: '700' }} color={c.warning}>{t('asgReturnedHint')}</T> : null}
            {sub.grade != null ? <T v="h3" color={c.success}>{t('asgScore')}: {sub.grade}/{x.maxScore}</T> : null}
            {sub.feedback ? <><T v="small">{t('teacherFeedback')}</T><T>{sub.feedback}</T></> : null}
          </Card>
        ) : null}

        {x.description ? <Card><Markdown>{x.description}</Markdown></Card> : null}

        {templates.length ? (
          <Card>
            <T v="h3">{t('asgTemplates')}</T>
            {templates.some((l) => l.copyUrl) ? <T v="small">{t('asgTemplatesHint')}</T> : null}
            {templates.map((l, i) => (
              <View key={i} style={{ gap: space.sm, paddingVertical: space.sm }}>
                <T v="label">{t(googleKindLabel[l.kind])}</T>
                {l.name ? <T style={{ fontWeight: '600' }}>{l.name}</T> : null}
                <Row>
                  <Button small kind="secondary" icon="open-outline" title={t('materialOpen')} onPress={() => openExternal(l.openUrl)} />
                  {l.copyUrl ? <Button small icon="copy-outline" title={t('materialMakeCopy')} onPress={() => openExternal(l.copyUrl!)} /> : null}
                </Row>
              </View>
            ))}
          </Card>
        ) : null}

        {sub && status !== 'NOT_SUBMITTED' ? (
          <Card testID="my-submission">
            <T v="h3">{t('yourSubmission')}</T>
            {sub.submittedAt ? <T v="small">{t('submitted')} {formatDate(sub.submittedAt, dateLocale, true)}{status === 'LATE' ? ` · ${t('asgLateSubmitted')}` : ''}</T> : null}
            {status === 'SUBMITTED' || status === 'LATE' ? <T v="small" color={c.info}>{t('asgAwaitingGrade')}</T> : null}
            {sub.linkUrl ? <Button small kind="ghost" icon="link-outline" title={sub.linkUrl} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} onPress={() => openExternal(sub.linkUrl!)} /> : null}
            {sub.fileUrl ? <Button small kind="ghost" icon="document-attach-outline" title={t('viewSubmittedFile')} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} onPress={() => openExternal(sub.fileUrl!)} /> : null}
            {sub.text ? <Markdown>{sub.text}</Markdown> : null}
          </Card>
        ) : null}

        {canSubmit(x) && !formOpen ? (
          <Button testID="asg-open-form" title={t('reSubmit')} icon="create-outline" kind="secondary" onPress={() => setFormOpen(true)} />
        ) : null}

        {canSubmit(x) && formOpen ? (
          <Card testID="submit-form">
            <T v="h3">{status === 'NOT_SUBMITTED' ? t('submitAssignment') : t('reSubmit')}</T>
            <T v="small">{t('provideAtLeastOne')}</T>
            <Input testID="asg-link" label={t('asgLinkLabel')} value={linkUrl} onChangeText={setLinkUrl} autoCapitalize="none" keyboardType="url"
              placeholder="https://" error={linkInvalid ? t('asgInvalidUrl') : null} hint={t('asgLinkHint')} />
            <Input testID="asg-text" label={t('textAnswer')} value={text} onChangeText={setText} multiline placeholder={t('writeAnswerHere')}
              style={{ minHeight: 140 }} hint={t('mMarkdownHint')} />
            <View style={{ gap: space.sm }}>
              <T v="small" style={{ fontWeight: '600' }}>{t('mAttachFile')}</T>
              {fileUrl ? (
                <Row style={{ backgroundColor: c.surfaceAlt, borderRadius: radius.md, padding: space.md }}>
                  <Icon name="document-attach" size={18} color={c.accent} />
                  <T style={{ flex: 1 }} numberOfLines={1}>{fileName || fileUrl}</T>
                  <Button small kind="ghost" icon="close" title={t('delete')} onPress={() => { setFileUrl(''); setFileName(''); }} />
                </Row>
              ) : null}
              {upload ? (
                <View testID="upload-progress" style={{ gap: 4 }}>
                  <T v="small" numberOfLines={1}>{upload.name} · {Math.round(upload.progress * 100)}%</T>
                  <ProgressBar value={upload.progress * 100} />
                </View>
              ) : (
                <Row style={{ flexWrap: 'wrap' }}>
                  <Button small kind="secondary" icon="images-outline" title={t('mGallery')} onPress={() => pickImage(false)} testID="asg-pick-gallery" />
                  <Button small kind="secondary" icon="camera-outline" title={t('mCamera')} onPress={() => pickImage(true)} testID="asg-pick-camera" />
                  <Button small kind="secondary" icon="folder-open-outline" title={t('mFiles')} onPress={pickDocument} testID="asg-pick-file" />
                </Row>
              )}
              <T v="faint">{t('mFileLimits')}</T>
            </View>
            {x.isOverdue ? <T v="small" color={c.danger}>{t('overdueLateMark')}</T> : null}
            {error ? <View testID="asg-error" style={{ backgroundColor: c.dangerBg, borderRadius: radius.md, padding: space.md }}><T color={c.danger}>{error}</T></View> : null}
            <T v="faint">{t('mDraftSaved')}</T>
            <Button testID="asg-submit" title={t('submit')} icon="send" loading={submit.isPending} disabled={!!upload} onPress={onSubmit} />
          </Card>
        ) : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

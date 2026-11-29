import { AssignmentList } from '@/components/AssignmentList';
import { ErrorView, LoadingView } from '@/components/ui';
import { useMyAssignments } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';

/** All assignments of all enrolled courses (GET /api/assignments/student/my). */
export default function AllAssignmentsScreen() {
  useActivitySection('assignments');
  const q = useMyAssignments();
  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  return <AssignmentList items={q.data ?? []} showCourse refreshing={q.isRefetching} onRefresh={() => q.refetch()} />;
}

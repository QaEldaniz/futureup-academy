import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { AssignmentList } from '@/components/AssignmentList';
import { ErrorView, LoadingView } from '@/components/ui';
import { qk } from '@/hooks/queries';
import { useActivitySection } from '@/lib/activity';
import { endpoints } from '@/lib/api';

/** Assignments of one course in the group's lesson order. */
export default function CourseAssignmentsScreen() {
  const { courseId } = useLocalSearchParams<{ courseId: string }>();
  useActivitySection('assignments', courseId);
  const q = useQuery({ queryKey: qk.courseAssignments(courseId), queryFn: () => endpoints.courseAssignments(courseId) });
  if (q.isPending) return <LoadingView />;
  if (q.isError && !q.data) return <ErrorView error={q.error} onRetry={() => q.refetch()} />;
  return <AssignmentList items={q.data ?? []} refreshing={q.isRefetching} onRefresh={() => q.refetch()} />;
}

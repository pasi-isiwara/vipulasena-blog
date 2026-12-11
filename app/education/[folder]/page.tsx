import { createFolderRoute } from '@/lib/folder-route';

const route = createFolderRoute('education');

export const generateMetadata = route.generateMetadata;
export default route.Page;

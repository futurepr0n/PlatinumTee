// courseId.js - Course ids name folders, so only plain ones are accepted
const COURSE_ID = /^[a-z0-9-]{1,40}$/;

export const isCourseId = value => typeof value === 'string' && COURSE_ID.test(value);

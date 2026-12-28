import mongoose from 'mongoose'; import dotenv from 'dotenv'; dotenv.config();
await mongoose.connect(process.env.MONGO_URI as string);
const c = await mongoose.connection.db!.collection('chats').findOne({ _id: new mongoose.Types.ObjectId('6b31e5b3feebcaa01e2f29c8') });
console.log('STATUS', c?.status, 'FEATURES', c?.features, 'PAY', c?.paymentStatus);
console.log('MESSAGES', (c?.messages||[]).map(m => ({ sender: m.sender, content: m.content, at: m.createdAt })));
await mongoose.disconnect();

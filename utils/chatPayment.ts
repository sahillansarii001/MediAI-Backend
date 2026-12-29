export const isChatPaid = async (chat: any): Promise<boolean> => {
    if (!chat) return false;
    return chat.paymentStatus === 'paid';
};

export const attachChatPaidFlag = async (chatDoc: any) => {
    const chatObj = typeof chatDoc?.toObject === 'function' ? chatDoc.toObject() : { ...chatDoc };
    chatObj.isPaid = await isChatPaid(chatObj);
    return chatObj;
};

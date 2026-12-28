/**
 * 架构介绍页（AboutPage）
 *
 * 完整支持中英双语，展示 DocMind AI / 智析知识库 的六大核心技术亮点与 GitHub 仓库入口。
 */

import * as React from "react";
import { motion, useInView } from "framer-motion";
import {
  Layers,
  Shield,
  Cpu,
  Database,
  Globe,
  Code2,
  BookOpen,
} from "lucide-react";
import { PageWrapper, SectionWrapper } from "@/components/layout/page-wrapper";
import { CTASection } from "@/components/sections";
import { GlassCard, GlassCardContent } from "@/components/ui/glass-card";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/i18n";

const highlightIcons = [Database, Layers, Shield, Cpu, Globe, Code2];

const highlightIconGradients = [
  "from-blue-500 to-cyan-500",
  "from-violet-500 to-purple-500",
  "from-emerald-500 to-teal-500",
  "from-amber-500 to-orange-500",
  "from-pink-500 to-rose-500",
  "from-sky-500 to-indigo-500",
];

const aboutShellReveal = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.78, ease: [0.42, 0, 0.58, 1] },
  },
};

const aboutHeaderStagger = {
  hidden: {},
  visible: {
    transition: { delayChildren: 0.22, staggerChildren: 0.08 },
  },
};

const aboutLineFade = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.72, ease: [0.42, 0, 0.58, 1] },
  },
};

const highlightCardVariants = {
  hidden: (index: number) => ({
    opacity: 1,
    y: 18,
    transition: { duration: 0.38, delay: index * 0.06, ease: [0.22, 1, 0.36, 1] },
  }),
  visible: (index: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.62, delay: index * 0.1, ease: [0.22, 1, 0.36, 1] },
  }),
};

function ArchitectureCard({
  title,
  description,
  index,
}: {
  title: string;
  description: string;
  index: number;
}) {
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const isInView = useInView(cardRef, {
    once: false,
    amount: 0.28,
    margin: "0px 0px -8% 0px",
  });

  const Icon = highlightIcons[index % highlightIcons.length];
  const iconGradient =
    highlightIconGradients[index % highlightIconGradients.length];

  return (
    <motion.div
      ref={cardRef}
      custom={index}
      variants={highlightCardVariants}
      initial="hidden"
      animate={isInView ? "visible" : "hidden"}
      className="min-w-0"
    >
      <GlassCard variant="hover" padding="lg" className="h-full">
        <GlassCardContent>
          <div className="mb-5 w-fit">
            <div
              className={`w-12 h-12 rounded-xl bg-gradient-to-br ${iconGradient} p-[1px] shadow-lg shadow-black/25`}
            >
              <div className="flex h-full w-full items-center justify-center rounded-[11px] border border-white/10 bg-slate-950/80 backdrop-blur-sm">
                <Icon className="w-6 h-6 text-white" />
              </div>
            </div>
          </div>
          <h3 className="mb-2 text-lg font-semibold text-white">{title}</h3>
          <p className="text-sm leading-relaxed text-white/90">{description}</p>
        </GlassCardContent>
      </GlassCard>
    </motion.div>
  );
}

export function AboutPage() {
  const { t } = useI18n();
  const headerRef = React.useRef<HTMLDivElement | null>(null);

  const headerInView = useInView(headerRef, {
    once: false,
    amount: 0.25,
    margin: "0px 0px 14% 0px",
  });

  return (
    <PageWrapper showBackground showFooter className="w-full overflow-x-clip">
      <SectionWrapper>
        {/* 标题区 */}
        <div ref={headerRef} className="mx-auto mb-16 max-w-5xl">
          <motion.div
            variants={aboutShellReveal}
            initial="hidden"
            animate={headerInView ? "visible" : "hidden"}
            className="rounded-[28px] shadow-glass-lg shadow-purple-500/20"
          >
            <GlassCard
              variant="default"
              radius="lg"
              padding="lg"
              className="border-white/15 !shadow-none text-center"
            >
              <GlassCardContent>
                <motion.div
                  variants={aboutHeaderStagger}
                  initial="hidden"
                  animate={headerInView ? "visible" : "hidden"}
                  className="flex flex-col items-center"
                >
                  <motion.div variants={aboutLineFade}>
                    <Badge
                      variant="default"
                      className="mb-4"
                      icon={<BookOpen className="w-3 h-3" />}
                    >
                      {t.about.badge}
                    </Badge>
                  </motion.div>
                  <motion.h1
                    variants={aboutLineFade}
                    className="heading-1 mb-6 text-white"
                  >
                    {t.about.titlePrefix}{" "}
                    <span className="gradient-text">{t.brand.fullName}</span>
                  </motion.h1>
                  <motion.p
                    variants={aboutLineFade}
                    className="body-large mx-auto max-w-3xl"
                  >
                    {t.about.subtitle}
                  </motion.p>
                </motion.div>
              </GlassCardContent>
            </GlassCard>
          </motion.div>
        </div>

        {/* 六大架构亮点 */}
        <div className="mb-10 grid grid-cols-1 gap-4 px-1 sm:mb-12 sm:gap-6 sm:px-0 md:grid-cols-2 xl:mb-16 lg:grid-cols-3">
          {t.about.highlights.map((item, index) => (
            <ArchitectureCard
              key={item.title}
              title={item.title}
              description={item.description}
              index={index}
            />
          ))}
        </div>
      </SectionWrapper>

      <CTASection />
    </PageWrapper>
  );
}

export default AboutPage;
